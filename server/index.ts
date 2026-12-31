import { createServer, type IncomingMessage } from 'node:http';
import { isIP } from 'node:net';
import { existsSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { RoomManager } from './rooms.js';
import { serveClient } from './static.js';

function peerAddress(req: IncomingMessage): string {
  // Only accept a proxy-appended client address on Render.
  const lastHop = process.env.RENDER && req.headers['x-forwarded-for']?.toString().split(',').at(-1)?.trim();
  return lastHop && isIP(lastHop) ? lastHop : req.socket.remoteAddress ?? 'unknown';
}

function permittedOrigin(req: IncomingMessage) {
  const origin = req.headers.origin;
  if (!origin) return true; // Non-browser WebSocket clients.
  try {
    const url = new URL(origin);
    return ['http:', 'https:'].includes(url.protocol) && url.host === req.headers.host?.toLowerCase();
  } catch {
    return false;
  }
}

const __dirname = fileURLToPath(new URL('.', import.meta.url));
// Works both from tsx (`server/index.ts`) and compiled (`dist-server/server/index.js`)
const PROJECT_ROOT = basename(resolve(__dirname, '..')) === 'dist-server'
  ? resolve(__dirname, '..', '..')
  : resolve(__dirname, '..');
const CLIENT_DIST = join(PROJECT_ROOT, 'dist-client');

export function startServer(
  port = Number(process.env.PORT ?? 2688),
  host = process.env.HOST ?? (process.env.RENDER || process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1'),
) {
  const manager = new RoomManager();

  const server = createServer((req, res) => {
    const rawUrl = req.url ?? '/';
    const pathname = rawUrl.split('?')[0] ?? '/';

    if (pathname === '/health') {
      const payload = JSON.stringify({ ready: true, game: 'dead-spin', ...manager.stats() });
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(payload);
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end();
      return;
    }

    if (existsSync(CLIENT_DIST)) {
      serveClient(req, res, CLIENT_DIST, pathname);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('DEAD SPIN Server Ready (run Vite dev server or pnpm build)');
  });

  const connections = new Map<string, number>();
  const awaitingPong = new WeakSet<WebSocket>();
  const wss: WebSocketServer = new WebSocketServer({
    server, path: '/ws', maxPayload: 16 * 1024, perMessageDeflate: false,
    verifyClient({ req }: { req: IncomingMessage }) {
      return permittedOrigin(req) && wss.clients.size < 256 &&
        (connections.get(peerAddress(req)) ?? 0) < 32;
    },
  });

  const heartbeat = setInterval(() => {
    for (const client of wss.clients) {
      if (client.readyState !== 1 || awaitingPong.has(client)) {
        client.terminate();
        continue;
      }
      awaitingPong.add(client);
      client.ping();
    }
  }, 25_000);
  heartbeat.unref();

  wss.on('connection', (ws, req) => {
    const ip = peerAddress(req);
    connections.set(ip, (connections.get(ip) ?? 0) + 1);
    ws.on('pong', () => awaitingPong.delete(ws));
    ws.on('message', (data, binary) => {
      if (binary) return ws.close(1003, 'JSON text only');
      manager.handleMessage(ws, String(data), ip);
    });
    ws.once('close', () => {
      const left = (connections.get(ip) ?? 1) - 1;
      if (left) connections.set(ip, left);
      else connections.delete(ip);
      manager.handleDisconnect(ws);
    });
    ws.on('error', () => ws.terminate());
  });

  return new Promise<{
    server: typeof server;
    port: number;
    close: () => Promise<void>;
  }>((resolveStart, rejectStart) => {
    server.once('error', rejectStart);
    server.listen(port, host, () => {
      const addr = server.address();
      const boundPort = typeof addr === 'object' && addr ? addr.port : port;
      console.log(`[DEAD SPIN] Listening on http://${host}:${boundPort}`);
      resolveStart({
        server,
        port: boundPort,
        close: () =>
          new Promise<void>((done) => {
            clearInterval(heartbeat);
            manager.close();
            for (const client of wss.clients) client.terminate();
            wss.close(() => server.close(() => done()));
          }),
      });
    });
  });
}

// Run directly when launched as entry script
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void startServer();
}
