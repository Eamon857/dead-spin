import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import type { ClientMessage, RoomPace, ServerMessage } from '../shared/protocol.js';
import { RoomManager } from '../server/rooms.js';

let rooms: RoomManager;
beforeEach(() => {
  vi.useFakeTimers();
  rooms = new RoomManager();
});
afterEach(() => {
  rooms.close();
  vi.useRealTimers();
});

// Fake transport, real JSON boundary, room lifecycle, phase timers and seat projection.
class Peer {
  readonly received: ServerMessage[] = [];
  readonly close = vi.fn();
  readonly terminate = vi.fn();
  readonly ws = {
    readyState: 1,
    send: (data: string) => this.received.push(JSON.parse(data)),
    close: this.close,
    terminate: this.terminate,
  } as unknown as WebSocket;

  send(value: ClientMessage, ip?: string) {
    rooms.handleMessage(this.ws, JSON.stringify(value), ip);
  }
  get last() {
    return this.received.at(-1)!;
  }
  get room() {
    return this.received.findLast((m) => m.type === 'STATE')!.room;
  }
  get game() {
    return this.room.game!;
  }
  get credentials() {
    const { code, token } = this.received.findLast((m) => m.type === 'WELCOME')!;
    return { code, token };
  }
  commit() {
    this.send({ type: 'ACTION', action: { type: 'COMMIT', cardIds: [this.game.self.hand[0]!.id], claimedAmount: 9 } });
  }
  drop() {
    rooms.handleDisconnect(this.ws);
  }
}

function table(count = 3, pace: RoomPace = 'relaxed', start = true) {
  const host = new Peer();
  host.send({ type: 'CREATE', name: '桌主', pace });
  const peers = [host];
  for (let i = 1; i < count; i++) {
    const peer = new Peer();
    peer.send({ type: 'JOIN', code: host.room.code, name: '朋友' + i });
    peer.send({ type: 'READY', ready: true });
    peers.push(peer);
  }
  if (start) host.send({ type: 'START' });
  return { host, second: peers[1]!, third: peers[2]!, peers };
}

describe('好友桌续局与房间边界', () => {
  it.each([3, 4, 5, 6])('%i 人用同一邀请码连玩三局，拒绝抢开、越权和过期续局', (count) => {
    const { host, second, peers } = table(count, 'standard');
    const startingSeats = peers.map((p) => p.credentials);
    for (let matchId = 1; matchId <= 3; matchId++) {
      expect(peers.map((p) => p.credentials)).toEqual(startingSeats);
      for (const p of peers) {
        expect(p.room).toMatchObject({ matchId, serverNow: Date.now(), game: { phase: 'COMMIT', round: 1 } });
        expect(p.game.self.hand).toHaveLength(5);
        expect(p.game.players.every((s) => s.alive && !s.isBot && s.bullets === 1)).toBe(true);
      }
      host.send({ type: 'PLAY_AGAIN', matchId });
      expect(host.last.type).toBe('ERROR');
      vi.advanceTimersByTime(10 * 60_000);
      expect(host.game.phase).toBe('GAME_OVER');
      second.send({ type: 'PLAY_AGAIN', matchId });
      expect(second.last.type).toBe('ERROR');
      if (matchId > 1) {
        host.send({ type: 'PLAY_AGAIN', matchId: matchId - 1 });
        expect(host.last.type).toBe('ERROR');
      }
      if (matchId < 3) host.send({ type: 'PLAY_AGAIN', matchId });
    }
  });

  it('预设 AI 可直接续局，终局离桌的替身 AI 则释放席位，同码补人后再开', () => {
    const { host, second } = table(2, 'standard', false);
    const code = host.room.code;
    host.send({ type: 'ADD_BOT' });
    host.send({ type: 'START' });
    vi.advanceTimersByTime(10 * 60_000);
    expect(host.room.needsLobby).toBe(false);
    host.send({ type: 'PLAY_AGAIN', matchId: 1 });
    expect(host.room).toMatchObject({ matchId: 2, game: { phase: 'COMMIT' } });
    vi.advanceTimersByTime(10 * 60_000);
    second.send({ type: 'LEAVE' });
    expect(host.room.needsLobby).toBe(true);
    host.send({ type: 'PLAY_AGAIN', matchId: 2 });
    expect(host.room).toMatchObject({ code, matchId: 2, game: null, needsLobby: false });
    expect(host.room.members.map((m) => [m.seat, m.isBot])).toEqual([[1, false], [3, true]]);
    const newcomer = new Peer();
    newcomer.send({ type: 'JOIN', code, name: '后到的朋友' });
    expect(newcomer.room.selfSeat).toBe(2);
    newcomer.send({ type: 'READY', ready: true });
    host.send({ type: 'START' });
    expect(newcomer.room).toMatchObject({ code, matchId: 3, game: { phase: 'COMMIT' } });
  });

  it('局中退桌和托管到终局的席位均被移除，留下的真人重新准备', () => {
    const { host, second, third } = table(5, 'standard');
    host.send({ type: 'LEAVE' });
    third.drop();
    vi.advanceTimersByTime(10 * 60_000);
    expect(second.room).toMatchObject({ hostSeat: 2, needsLobby: true });
    second.send({ type: 'PLAY_AGAIN', matchId: 1 });
    expect(second.room.game).toBeNull();
    expect(second.room.members.map((m) => [m.seat, m.ready])).toEqual([[2, true], [4, false], [5, false]]);
    second.send({ type: 'START' });
    expect(second.last.type).toBe('ERROR');
    const back = new Peer();
    back.send({ type: 'RECONNECT', ...third.credentials });
    expect(back.last.type).toBe('LEFT');
  });

  it('终局回候场保留剩余的回座时间，超时释放，已回座者不会被清走', () => {
    const { host, second, third } = table(3, 'standard');
    vi.advanceTimersByTime(10 * 60_000);
    second.drop();
    third.drop();
    vi.advanceTimersByTime(12_000);
    host.send({ type: 'PLAY_AGAIN', matchId: 1 });
    expect(host.room.game).toBeNull();
    expect(host.room.members).toHaveLength(3);
    const back = new Peer();
    back.send({ type: 'RECONNECT', ...second.credentials });
    expect(back.room).toMatchObject({ selfSeat: 2, game: null });
    vi.advanceTimersByTime(3000);
    expect(host.room.members.map((m) => m.seat)).toEqual([1, 2]);
    expect(back.room.members[1]).toMatchObject({ ready: false, managed: false, online: true });
  });

  it('入桌失败保留原座，换桌成功才释放原座', () => {
    const { host, second } = table(3, 'relaxed', false);
    const other = table(6, 'relaxed', false);
    const target = table(3, 'relaxed', false);
    for (const code of ['000000', other.host.room.code]) {
      host.send({ type: 'JOIN', name: '换桌', code });
      expect(host.last.type).toBe('ERROR');
    }
    other.host.send({ type: 'START' });
    host.send({ type: 'JOIN', name: '换桌', code: other.host.room.code });
    expect(host.last.type).toBe('ERROR');
    host.send({ type: 'RECONNECT', ...second.credentials });
    expect(host.last.type).toBe('ERROR');
    host.send({ type: 'SET_PACE', pace: 'fast' });
    expect(second.room.pace).toBe('fast');
    host.send({ type: 'JOIN', name: '换桌', code: target.host.room.code });
    expect(host.room.code).toBe(target.host.room.code);
    expect(second.room.members).toHaveLength(2);
    expect(second.room.hostSeat).toBe(2);
  });
});

describe('断线与托管', () => {
  it('宽限期内同 token 回到原房原席，新连接覆盖旧连接时发 4001', () => {
    const { host, second } = table();
    const credentials = host.credentials;
    host.drop();
    vi.advanceTimersByTime(14_999);
    expect(second.room.hostSeat).toBe(1);
    const back = new Peer();
    back.send({ type: 'RECONNECT', ...credentials });
    expect(back.game.self.hand).toEqual(host.game.self.hand);
    const replacement = new Peer();
    replacement.send({ type: 'RECONNECT', ...credentials });
    expect(back.close).toHaveBeenCalledWith(4001, expect.any(String));
    back.drop();
    vi.advanceTimersByTime(20_000);
    expect(rooms.stats().connections).toBe(3);
    expect(second.room.hostSeat).toBe(1);
    expect(second.room.members[0]).toMatchObject({ online: true, managed: false });
    expect(replacement.room.selfSeat).toBe(1);
    expect(replacement.game.self.hasCommitted).toBe(false);
  });

  it('已准备但离线者阻止开局，15 秒后候场空位释放并交给在线桌主', () => {
    const { host, second, third } = table(3, 'relaxed', false);
    second.drop();
    host.send({ type: 'START' });
    expect(host.last.type).toBe('ERROR');
    host.drop();
    vi.advanceTimersByTime(15_000);
    expect(third.room.hostSeat).toBe(3);
    expect(third.room.members).toHaveLength(1);
    const back = new Peer();
    back.send({ type: 'RECONNECT', ...host.credentials });
    expect(back.last).toMatchObject({ type: 'LEFT', text: expect.any(String) });
    back.send({ type: 'JOIN', code: third.room.code, name: '回桌' });
    expect(back.room.selfSeat).toBe(1);
    expect(back.room.hostSeat).toBe(3);
  });

  it('不限时局离线桌主转托管，回座保留已扣暗牌，后续操作由自己决定', () => {
    const { host, second, third } = table();
    host.drop();
    second.commit();
    third.commit();
    vi.advanceTimersByTime(15_000);
    expect(second.room.hostSeat).toBe(2);
    expect(second.room.members[0]).toMatchObject({ online: false, managed: true, isBot: false });
    vi.advanceTimersToNextTimer(); // First managed action; reconnect before its next decision.
    expect(second.game.phase).toBe('DECIDE');
    const back = new Peer();
    back.send({ type: 'RECONNECT', ...host.credentials });
    expect(back.game.self.hasCommitted).toBe(true);
    expect(back.room.members[0]).toMatchObject({ online: true, managed: false });
    expect(back.room.hostSeat).toBe(2);
    vi.advanceTimersByTime(3000);
    expect(back.game.self.hasDecided).toBe(false);
    back.send({ type: 'ACTION', action: { type: 'DECIDE', kind: 'HOLD' } });
    expect(back.game.self.hasDecided).toBe(true);
  });

  it('不限时局掉线幽灵的投票也能托管推进，不会卡在下一轮', () => {
    const { host, second, third, peers } = table();
    // Make the first accusation lethal independent of the random deal.
    rooms['rooms'].get(host.room.code)!.game!.players[0]!.bullets = 6;
    for (const p of peers) p.commit();
    host.send({ type: 'ACTION', action: { type: 'DECIDE', kind: 'HOLD' } });
    second.send({ type: 'ACTION', action: { type: 'DECIDE', kind: 'ACCUSE', targetSeat: 1 } });
    third.send({ type: 'ACTION', action: { type: 'DECIDE', kind: 'HOLD' } });
    expect(host.game.self.alive).toBe(false);
    for (const p of peers) p.send({ type: 'NEXT_STEP' });
    for (const p of [second, third]) {
      if (p.game.phase === 'SHOP' && !p.game.self.shopDone) {
        p.send({ type: 'ACTION', action: { type: 'SHOP_BUY', item: null } });
      }
    }
    expect(host.game.phase).toBe('GHOST_VOTE');
    host.drop();
    vi.advanceTimersByTime(17_000);
    expect(second.game).toMatchObject({ phase: 'COMMIT', round: 2 });
  });

  it('主动离桌立即换主并由 AI 完成本局，旧 token 失效', () => {
    const { host, second } = table();
    host.send({ type: 'LEAVE' });
    expect(second.room.hostSeat).toBe(2);
    expect(second.room.members[0]).toMatchObject({ isBot: true, managed: false });
    host.send({ type: 'RECONNECT', ...host.credentials });
    expect(host.last.type).toBe('LEFT');
    vi.advanceTimersByTime(2000);
    expect(second.game.players[0]!.hasCommitted).toBe(true);
  });
});

describe('房间回收', () => {
  it('断开积压连接，其他玩家继续接收新快照', () => {
    const { host, second, third } = table();
    Object.defineProperty(second.ws, 'bufferedAmount', { value: 256 * 1024 + 1 });
    host.commit();
    expect(second.terminate).toHaveBeenCalledTimes(1);
    expect(third.game.players[0]!.hasCommitted).toBe(true);
  });

  it('最后一人掉线 3 分钟后回收，AI 与超时广播不能续命', () => {
    const { peers } = table(6, 'standard');
    for (const p of peers) p.drop();
    vi.advanceTimersByTime(179_999);
    expect(rooms.stats()).toEqual({ rooms: 1, connections: 0 });
    vi.advanceTimersByTime(1);
    expect(rooms.stats()).toEqual({ rooms: 0, connections: 0 });
    expect(vi.getTimerCount()).toBe(1); // only manager sweep
  });

  it('在线空闲 45 分钟清索引并发 LEFT，PING 不续命，原连接可重新建房', () => {
    const { host, peers } = table(3, 'relaxed', false);
    vi.advanceTimersByTime(44 * 60_000);
    host.send({ type: 'PING' });
    expect(host.last.type).toBe('PONG');
    vi.advanceTimersByTime(60_000);
    expect(rooms.stats()).toEqual({ rooms: 0, connections: 0 });
    for (const p of peers) expect(p.last).toMatchObject({ type: 'LEFT', text: expect.any(String) });
    host.send({ type: 'START' });
    expect(host.last.type).toBe('ERROR');
    host.send({ type: 'CREATE', name: '新牌桌' });
    expect(rooms.stats()).toEqual({ rooms: 1, connections: 1 });
  });
});

describe('WebSocket 消息校验和限频', () => {
  it('畸形消息、非法枚举、越权字段及无效目标都不改变状态', () => {
    const { host, second } = table();
    const original = second.received.length;
    rooms.handleMessage(host.ws, '{');
    expect(host.last.type).toBe('ERROR');
    const bad: unknown[] = [
      null, [], { type: 'UNKNOWN' }, { type: 'CREATE', name: '名字超过十个字符就不应该被接受' },
      { type: 'READY', ready: 'false' }, { type: 'SET_PACE', pace: 'wrong' },
      { type: 'STICKER', sticker: 'constructor', targetSeat: 1 },
      { type: 'STICKER', sticker: 'ACTING', targetSeat: 6 },
      { type: 'STICKER', sticker: 'GHOST_FAKE', targetSeat: 2 },
      ...[
        { type: 'COMMIT', cardIds: null, claimedAmount: 3 },
        { type: 'COMMIT', cardIds: ['c9999'], claimedAmount: 3 },
        { type: 'COMMIT', cardIds: ['c1', 'c1'], claimedAmount: 3 },
        { type: 'COMMIT', cardIds: ['c1'], claimedAmount: 1.5 },
        { type: 'COMMIT', cardIds: ['c1'], claimedAmount: 3, seat: 2 },
        { type: 'USE_ITEM', item: 'UNKNOWN' },
        { type: 'DECIDE', kind: 'ACCUSE', targetSeat: 7 },
        { type: 'DECIDE', kind: 'UNKNOWN' },
        { type: 'SHOP_BUY', item: 'constructor' },
      ].map((action) => ({ type: 'ACTION', action })),
    ];
    for (const value of bad) {
      rooms.handleMessage(host.ws, JSON.stringify(value));
      expect(host.last.type).toBe('ERROR');
    }
    expect(second.received).toHaveLength(original);
    host.commit();
    expect(host.game.self.hasCommitted).toBe(true);
    host.commit();
    expect(host.last.type).toBe('ERROR');
    expect(host.game.self.hand).toHaveLength(4);
  });

  it('按连接分别限制贴纸、敲桌和普通消息，冷却后可继续', () => {
    const { host, second } = table();
    const sticker = { type: 'STICKER', sticker: 'ACTING', targetSeat: 2 } as const;
    for (let i = 0; i < 3; i++) {
      host.send(sticker);
      host.send({ type: 'KNOCK' });
    }
    expect(second.received.filter((m) => m.type === 'STICKER')).toHaveLength(1);
    expect(second.received.filter((m) => m.type === 'KNOCK')).toHaveLength(1);
    vi.advanceTimersByTime(800);
    host.send(sticker);
    expect(second.last.type).toBe('STICKER');
    vi.advanceTimersByTime(700);
    host.send({ type: 'KNOCK' });
    expect(second.last.type).toBe('KNOCK');
    const unseated = new Peer();
    for (let i = 0; i < 30; i++) unseated.send({ type: 'PING' });
    expect(unseated.received.filter((m) => m.type === 'PONG')).toHaveLength(24);
    expect(unseated.last.type).toBe('ERROR');
    vi.advanceTimersByTime(1000);
    unseated.send({ type: 'PING' });
    expect(unseated.last.type).toBe('PONG');
  });

  it('每秒最多处理十二次行动，重复提交不影响同桌的行动额度', () => {
    const { host, second } = table();
    for (let i = 0; i < 12; i++) host.commit();
    expect(host.last).toMatchObject({ type: 'ERROR', text: '本轮已提交扣牌' });
    host.commit();
    expect(host.last).toMatchObject({ type: 'ERROR', text: '操作过快，请稍后再试' });
    second.commit();
    expect(second.game.self.hasCommitted).toBe(true);
    expect(host.game.self.hand).toHaveLength(4);
  });

  it('同一 IP 多连接共享建房限频，其他 IP 独立计数', () => {
    const fresh = new Peer();
    for (let i = 0; i < 12; i++) new Peer().send({ type: 'CREATE', name: '朋友' }, 'local');
    fresh.send({ type: 'CREATE', name: '朋友' }, 'local');
    expect(fresh.last.type).toBe('ERROR');
    fresh.send({ type: 'CREATE', name: '朋友' }, 'different');
    expect(fresh.last.type).toBe('STATE');
    vi.advanceTimersByTime(60_000);
    fresh.send({ type: 'CREATE', name: '朋友' }, 'local');
    expect(fresh.last.type).toBe('STATE');
  });
});
