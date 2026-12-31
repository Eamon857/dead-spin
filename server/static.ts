import { createReadStream, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.txt': 'text/plain; charset=utf-8',
};

// Single byte range, including WebKit's two-byte probe and suffix reads.
function byteRange(header: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start <= end && start < size ? { start, end } : null;
}

export function serveClient(req: IncomingMessage, res: ServerResponse, root: string, path: string): void {
  const file = resolve(root, '.' + (path === '/' ? '/index.html' : path));
  if (!file.startsWith(root + sep)) {
    res.writeHead(404).end();
    return;
  }
  let stat;
  try {
    stat = statSync(file, { throwIfNoEntry: false });
  } catch {
    // Unreadable paths (for example an overlong filename) must not stop the room process.
    res.writeHead(404).end();
    return;
  }
  if (!stat?.isFile()) {
    if (path !== '/' && !extname(path)) return serveClient(req, res, root, '/');
    res.writeHead(404).end();
    return;
  }
  const size = stat.size;
  const range = req.method === 'GET' ? req.headers.range : undefined;
  const part = range ? byteRange(range, size) : null;
  if (range && !part) {
    res.writeHead(416, { 'Content-Range': 'bytes */' + size }).end();
    return;
  }
  if (part) res.setHeader('Content-Range', `bytes ${part.start}-${part.end}/${size}`);
  res.writeHead(part ? 206 : 200, {
    'Content-Type': MIME[extname(file)] ?? 'application/octet-stream',
    'Cache-Control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    'Content-Length': part ? part.end - part.start + 1 : size,
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
  });
  if (req.method === 'HEAD' || !size) {
    res.end();
    return;
  }
  // A browser may cancel an MP3 stream when switching tabs or seeking.
  pipeline(createReadStream(file, part ?? {}), res, () => {});
}
