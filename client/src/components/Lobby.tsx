import { useState, type FormEvent } from 'react';
import type { RoomPace, RoomSnapshot } from '../../../shared/protocol.js';
import { client } from '../net/client.js';
import { sound } from '../audio/sound.js';
import { Dust, Icon, Portrait, Prop } from './Art.js';

const NICKNAMES = ['红桃七', '黑桃K', '金筹码', '老狐狸', '暗庄客', '银弹巢', '午夜鬼', '牌桌王'];
const PACES: { id: RoomPace; name: string; sub: string }[] = [
  { id: 'relaxed', name: '好友嘴炮', sub: '不限时' },
  { id: 'standard', name: '标准紧凑', sub: '18 秒/拍' },
  { id: 'fast', name: '极速快桌', sub: '12 秒/拍' },
];

export function Entry({
  status,
  onOpenRules,
}: {
  status: 'connecting' | 'connected' | 'reconnecting';
  onOpenRules: () => void;
}) {
  const initialCode = new URLSearchParams(location.search).get('room')?.toUpperCase() ?? '';
  const [joining, setJoining] = useState(Boolean(initialCode));
  const [code, setCode] = useState(initialCode);
  const [name, setName] = useState(() => {
    try {
      return localStorage.getItem('ds.name') || NICKNAMES[Math.floor(Math.random() * NICKNAMES.length)]!;
    } catch {
      return NICKNAMES[0]!;
    }
  });

  const saveName = (v: string) => {
    setName(v);
    try {
      localStorage.setItem('ds.name', v);
    } catch {
      // ignore
    }
  };

  const launch = (mode: 'room' | 'solo' | 'tutorial' | 'join', e?: FormEvent) => {
    e?.preventDefault();
    sound.unlock();
    sound.play('chip');
    const trimmed = name.trim();
    if (!trimmed) {
      client.notify('请先给自己起个名字', true);
      return;
    }
    if (mode === 'join') {
      if (code.trim().length !== 6) {
        client.notify('请输入 6 位房间邀请码', true);
        return;
      }
      client.send({ type: 'JOIN', code: code.trim().toUpperCase(), name: trimmed });
      return;
    }
    client.send({ type: 'CREATE', name: trimmed, mode });
  };

  const busy = status !== 'connected';

  return (
    <main className="foyer-wrap" data-join={joining}>
      <div className="foyer-scene" aria-hidden="true">
        <Dust count={36} />
        <i className="neon-spade" />
      </div>
      <form className="foyer-card" onSubmit={(e) => launch(joining ? 'join' : 'room', e)}>
        <div className="brand-hero">
          <h1 className="brand-title">
            空膛<span>加注</span>
          </h1>
          <div className="brand-sub" lang="en">
            DEAD SPIN
          </div>
        </div>
        <div className="foyer-meta">
          3–6 人 <i /> 吹牛对决 <i /> 约 10 分钟
        </div>

        <div className="field-row">
          <label htmlFor="ds-name">名号</label>
          <input
            id="ds-name"
            value={name}
            maxLength={10}
            autoComplete="off"
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => saveName(e.target.value)}
            placeholder="最多 10 字"
          />
          <Icon name="pen" size={17} />
        </div>
        {joining && (
          <div className="field-row">
            <label htmlFor="ds-code">房号</label>
            <input
              id="ds-code"
              className="code-input"
              value={code}
              maxLength={6}
              autoComplete="off"
              placeholder="6 位字母数字"
              spellCheck="false"
              onChange={(e) => setCode(e.target.value.trim().toUpperCase())}
            />
            <Icon name="pen" size={17} />
          </div>
        )}
        {busy && (
          <div className="wake-note" role="status">
            {status === 'connecting' ? '正在唤醒云端牌桌，请稍候…' : '连接中断，正在自动重连…'}
          </div>
        )}

        <div className="foyer-actions">
          <button type="submit" className="btn-gold" disabled={busy}>
            <Icon name={joining ? 'join' : 'plus'} />
            {joining ? '凭码入桌' : '创建好友房'}
          </button>
          {joining ? (
            <button
              type="button"
              className="btn-ghost"
              onClick={() => {
                setJoining(false);
                history.replaceState(null, '', location.pathname);
              }}
            >
              <Icon name="back" />
              返回主页
            </button>
          ) : (
            <button type="button" className="btn-emerald" onClick={() => setJoining(true)}>
              <Icon name="join" />
              输入房号加入
            </button>
          )}
        </div>
        {!joining && (
          <button
            type="button"
            className="btn-crimson solo"
            aria-label="单人秒开 (vs 3 AI)"
            disabled={busy}
            onClick={() => launch('solo')}
          >
            <Icon name="bolt" /> 单人秒开 <span>VS 3 AI</span>
          </button>
        )}
        <div className="foyer-sublinks">
          {!joining && (
            <button type="button" disabled={busy} onClick={() => launch('tutorial')}>
              <Icon name="play" size={15} />
              60 秒上手教程
            </button>
          )}
          <button type="button" onClick={onOpenRules}>
            <Icon name="book" size={16} />
            快速看规则
          </button>
        </div>
      </form>
    </main>
  );
}

export function WaitingLobby({ room, onOpenRules }: { room: RoomSnapshot; onOpenRules: () => void }) {
  const isHost = room.hostSeat === room.selfSeat;
  const me = room.members.find((m) => m.seat === room.selfSeat);
  const canStart =
    room.members.length >= 3 &&
    room.members.every((m) => m.online && (m.isBot || m.seat === room.hostSeat || m.ready));

  const inviteUrl = `${location.origin}/?room=${room.code}`;

  const copyInvite = async () => {
    sound.play('chip');
    try {
      await navigator.clipboard.writeText(inviteUrl);
      client.notify('已复制邀请链接，发给微信/好友群即可一键入桌！');
    } catch {
      client.notify(`请手动复制链接：${inviteUrl}`);
    }
  };

  return (
    <main className="waiting-wrap">
      <Dust />
      <section className="waiting-table">
        <header className="waiting-title">
          <h1>好友牌桌</h1>
          <button type="button" className="btn-ghost" onClick={onOpenRules}>
            <Icon name="book" size={16} />
            规则
          </button>
          <button type="button" className="btn-ghost" onClick={() => client.send({ type: 'LEAVE' })}>
            离开
          </button>
        </header>
        <div className="code-banner">
          <div>
            <span>房间邀请码</span>
            <div className="code-value" data-testid="room-code">
              {room.code}
            </div>
          </div>
          <button type="button" className="btn-gold" onClick={() => void copyInvite()}>
            <Icon name="copy" size={16} />
            复制邀请链接
          </button>
        </div>

        <div>
          <div className="lobby-label">
            对局节奏 <span>{isHost ? '桌主可调' : '由桌主决定'}</span>
          </div>
          <div className="pace-row">
            {PACES.map((p) => (
              <button
                key={p.id}
                type="button"
                className="pace-btn"
                disabled={!isHost}
                aria-pressed={room.pace === p.id}
                onClick={() => {
                  sound.play('card');
                  client.send({ type: 'SET_PACE', pace: p.id });
                }}
              >
                {p.name}
                <small>{p.sub}</small>
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="lobby-label">
            满 3 人可开局 <span>{room.members.length} / 6</span>
          </div>
          <ol className="seat-grid">
            {Array.from({ length: 6 }, (_, i) => {
              const seatNum = i + 1;
              const m = room.members.find((x) => x.seat === seatNum);
              return (
                <li key={seatNum} className={`seat-slot ${m ? 'taken' : ''}`}>
                  <span className="seat-num">{seatNum}</span>
                  {m ? <Portrait seat={seatNum} /> : <Prop name="deck" />}
                  {m ? (
                    <>
                      <span className="seat-name" title={m.name}>
                        {m.name}
                      </span>
                      <span className={`seat-badge ${m.ready || m.seat === room.hostSeat ? '' : 'wait'}`}>
                        {m.seat === room.selfSeat && '你 · '}
                        {!m.online
                          ? '回座中'
                          : m.isBot
                            ? 'AI'
                            : m.seat === room.hostSeat
                              ? '桌主'
                              : m.ready
                                ? '已准备'
                                : '未准备'}
                      </span>
                      {isHost && m.isBot && (
                        <button
                          type="button"
                          aria-label={`移除${m.name}`}
                          className="remove-bot"
                          onClick={() => client.send({ type: 'REMOVE_BOT', seat: m.seat })}
                        >
                          ×
                        </button>
                      )}
                    </>
                  ) : (
                    <span className="seat-name">空席</span>
                  )}
                </li>
              );
            })}
          </ol>
        </div>

        <div className="foyer-actions">
          {isHost ? (
            <>
              <button
                type="button"
                className="btn-gold"
                disabled={!canStart}
                onClick={() => {
                  sound.play('chip');
                  client.send({ type: 'START' });
                }}
              >
                开始开局
              </button>
              <button
                type="button"
                className="btn-ghost"
                disabled={room.members.length >= 6}
                onClick={() => {
                  sound.play('card');
                  client.send({ type: 'ADD_BOT' });
                }}
              >
                ＋ 添加 AI 补位
              </button>
            </>
          ) : (
            <button
              type="button"
              className={me?.ready ? 'btn-ghost' : 'btn-emerald'}
              style={{ gridColumn: '1 / -1' }}
              onClick={() => {
                sound.play('chip');
                client.send({ type: 'READY', ready: !me?.ready });
              }}
            >
              {me?.ready ? '取消准备' : '我准备好了'}
            </button>
          )}
        </div>
      </section>
    </main>
  );
}
