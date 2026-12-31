import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { startServer } from '../server/index.js';
import type { ClientMessage, RoomSnapshot, ServerMessage } from '../shared/protocol.js';

function connect(port: number) {
  return new Promise<{
    ws: WebSocket;
    send: (m: ClientMessage) => void;
    waitFor: <T extends ServerMessage['type']>(
      type: T,
      pred?: (msg: Extract<ServerMessage, { type: T }>) => boolean,
    ) => Promise<Extract<ServerMessage, { type: T }>>;
  }>((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const queue: ServerMessage[] = [];
    const waiters: Array<(m: ServerMessage) => boolean> = [];

    ws.on('message', (raw) => {
      const parsed = JSON.parse(String(raw)) as ServerMessage;
      for (let i = 0; i < waiters.length; i++) {
        if (waiters[i]!(parsed)) {
          waiters.splice(i, 1);
          return;
        }
      }
      queue.push(parsed);
    });
    ws.once('error', reject);
    ws.once('open', () => {
      resolve({
        ws,
        send: (m) => ws.send(JSON.stringify(m)),
        waitFor: (type, pred) =>
          new Promise((res, rej) => {
            const match = (m: ServerMessage): m is Extract<ServerMessage, { type: typeof type }> =>
              m.type === type && (!pred || pred(m as Extract<ServerMessage, { type: typeof type }>));
            const idx = queue.findIndex(match);
            if (idx >= 0) {
              const hit = queue.splice(idx, 1)[0]!;
              res(hit as Extract<ServerMessage, { type: typeof type }>);
              return;
            }
            const timer = setTimeout(() => rej(new Error(`Timeout waiting for ${type}`)), 6000);
            waiters.push((m) => {
              if (match(m)) {
                clearTimeout(timer);
                res(m);
                return true;
              }
              return false;
            });
          }),
      });
    });
  });
}

describe('WebSocket 权威联机房间测试', () => {
  let srv: Awaited<ReturnType<typeof startServer>>;

  beforeAll(async () => {
    srv = await startServer(0, '127.0.0.1');
  });

  afterAll(async () => {
    await srv.close();
  });

  it('建房、凭码加入、加 AI、同步扣牌表态并严格隔离双方手牌', async () => {
    const a = await connect(srv.port);
    const b = await connect(srv.port);
    try {
      a.send({ type: 'CREATE', name: '老板', pace: 'relaxed' });
      const wA = await a.waitFor('WELCOME');
      await a.waitFor('STATE');

      b.send({ type: 'JOIN', code: wA.code, name: '小弟' });
      await b.waitFor('WELCOME');
      await b.waitFor('STATE');

      a.send({ type: 'ADD_BOT' });
      await a.waitFor('STATE', (s) => s.room.members.length === 3);

      b.send({ type: 'READY', ready: true });
      await a.waitFor('STATE', (s) => s.room.members.every((m) => m.ready));

      a.send({ type: 'START' });
      const stA = await a.waitFor('STATE', (s) => s.room.game?.phase === 'COMMIT');
      const stB = await b.waitFor('STATE', (s) => s.room.game?.phase === 'COMMIT');

      const handA = stA.room.game!.self.hand;
      const handB = stB.room.game!.self.hand;
      expect(handA).toHaveLength(5);
      expect(handB).toHaveLength(5);
      // 双方手牌 ID 完全隔离
      expect(handA.some((c) => handB.some((x) => x.id === c.id))).toBe(false);

      a.send({ type: 'ACTION', action: { type: 'COMMIT', cardIds: [handA[0]!.id], claimedAmount: 3 } });
      b.send({ type: 'ACTION', action: { type: 'COMMIT', cardIds: [handB[0]!.id], claimedAmount: 4 } });

      const decA: { room: RoomSnapshot } = await a.waitFor('STATE', (s) => s.room.game?.phase === 'DECIDE');
      expect(decA.room.game!.players.every((p) => p.claimedAmount !== null)).toBe(true);

      // 断线重连测试
      b.ws.close();
      const b2 = await connect(srv.port);
      b2.send({ type: 'RECONNECT', code: wA.code, token: (await Promise.resolve('')).toString() });
      await b2.waitFor('LEFT');
      b2.ws.close();
    } finally {
      a.ws.close();
      b.ws.close();
    }
  });
});
