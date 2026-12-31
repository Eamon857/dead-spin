import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { startServer } from '../server/index.js';
import { serveClient } from '../server/static.js';

describe('部署入口', () => {
  let srv: Awaited<ReturnType<typeof startServer>>;
  let base: string;
  let endpoint: string;

  beforeAll(async () => {
    // Only accelerate the heartbeat and GC clocks. WebSocket I/O remains real.
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    srv = await startServer(0, '127.0.0.1');
    base = 'http://127.0.0.1:' + srv.port;
    endpoint = 'ws://127.0.0.1:' + srv.port + '/ws';
  });

  afterAll(async () => {
    await srv.close();
    vi.useRealTimers();
  });

  it('/health 返回不缓存的只读状态，静态入口拒绝非 GET/HEAD 请求', async () => {
    const res = await fetch(base + '/health');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ ready: true, game: 'dead-spin', rooms: 0, connections: 0 });
    const post = await fetch(base + '/', { method: 'POST' });
    expect(post.status).toBe(405);
  });

  it('同 Host 的 HTTP 与 HTTPS Origin 均可握手，跨站握手被拒绝', async () => {
    for (const origin of [base, base.replace('http:', 'https:')]) {
      const peer = new WebSocket(endpoint, { origin });
      await once(peer, 'open');
      const pong = once(peer, 'message');
      peer.send(JSON.stringify({ type: 'PING' }));
      expect(JSON.parse(String((await pong)[0]))).toEqual({ type: 'PONG' });
      peer.close();
      await once(peer, 'close');
    }
    const other = new WebSocket(endpoint, { origin: 'https://other.invalid' });
    await expect(once(other, 'open')).rejects.toThrow(/401/);
  });

  it('25 秒发心跳，下次检查仅清理未回复 pong 的连接', async () => {
    const live = new WebSocket(endpoint);
    const stalled = new WebSocket(endpoint, { autoPong: false });
    await Promise.all([once(live, 'open'), once(stalled, 'open')]);
    const firstPing = Promise.all([once(live, 'ping'), once(stalled, 'ping')]);
    vi.advanceTimersByTime(25_000);
    await firstPing;
    // The automatic pong precedes this frame on the same TCP stream.
    const reply = once(live, 'message');
    live.send(JSON.stringify({ type: 'PING' }));
    await reply;
    const dropped = once(stalled, 'close');
    const secondPing = once(live, 'ping');
    vi.advanceTimersByTime(25_000);
    await Promise.all([dropped, secondPing]);
    expect(stalled.readyState).toBe(WebSocket.CLOSED);
    expect(live.readyState).toBe(WebSocket.OPEN);
    live.close();
    await once(live, 'close');
  });
});

describe('移动端 MP3 字节范围请求', () => {
  // CI runs tests before vite build. Use the same handler against the public tree.
  const root = resolve('client/public');
  const source = readFileSync(join(root, 'sound/lounge.mp3'));
  const server = createServer((req, res) => serveClient(req, res, root, req.url ?? '/'));
  let url: string;

  beforeAll(async () => {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('静态测试服务未监听 TCP');
    url = 'http://127.0.0.1:' + addr.port + '/sound/lounge.mp3';
  });

  afterAll(async () => {
    server.close();
    await once(server, 'close');
  });

  it('HEAD 只返回完整文件头部', async () => {
    const res = await fetch(url, { method: 'HEAD' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('audio/mpeg');
    expect(res.headers.get('accept-ranges')).toBe('bytes');
    expect(res.headers.get('content-length')).toBe(String(source.length));
    expect((await res.arrayBuffer()).byteLength).toBe(0);
  });

  it.each([
    ['bytes=0-1', 0, 1],
    ['bytes=25-45', 25, 45],
    ['bytes=-32', source.length - 32, source.length - 1],
    ['bytes=' + (source.length - 10) + '-', source.length - 10, source.length - 1],
  ] as const)('GET %s 返回准确区间及内容', async (range, start, end) => {
    const res = await fetch(url, { headers: { Range: range } });
    expect(res.status).toBe(206);
    expect(res.headers.get('content-range')).toBe('bytes ' + start + '-' + end + '/' + source.length);
    expect(res.headers.get('content-length')).toBe(String(end - start + 1));
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(bytes.equals(source.subarray(start, end + 1))).toBe(true);
  });

  it.each(['bytes=' + source.length + '-', 'bytes=10-1', 'bytes=0-1,3-4'])(
    '不可满足的单段或不支持的多段 %s 返回 416',
    async (range) => {
      const res = await fetch(url, { headers: { Range: range } });
      expect(res.status).toBe(416);
      expect(res.headers.get('content-range')).toBe('bytes */' + source.length);
      expect((await res.arrayBuffer()).byteLength).toBe(0);
    },
  );
});
