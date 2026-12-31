// Run after the production build. The browser talks directly to our local /ws.
import { silentPage } from './silent_browser.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { startServer } from '../dist-server/server/index.js';

const out = join(process.cwd(), process.env.DS_ACCEPTANCE_DIR || 'output/acceptance', 'session');
mkdirSync(out, { recursive: true });
const server = await startServer(0, '127.0.0.1');
const base = 'http://127.0.0.1:' + server.port;
const channel = process.env.PW_CHANNEL || 'chrome';
const report = { channel, checks: [], expectedOfflineErrors: 0, errors: [] };
const traces = new Map();
const interrupted = new WeakSet();
const button = (page, name) => page.getByRole('button', { name, exact: true });
const screenshot = (page, file) => page.screenshot({ path: join(out, file + '.png'), fullPage: true });
const connected = (page) => expect(page.locator('.casino-shell')).toHaveAttribute('data-status', 'connected');
const roomParam = (page) => new URL(page.url()).searchParams.get('room');
const session = (page) => page.evaluate(() => sessionStorage.getItem('deadspin.session'));
const health = async () => (await fetch(base + '/health')).json();
let browser;

async function changeNetwork(page, offline) {
  const context = page.context();
  if (offline) interrupted.add(context);
  await context.setOffline(offline);
  if (!offline) {
    await connected(page);
    interrupted.delete(context);
  }
}

// Read only public seating information and counts. Never write tokens or hands.
function observe(page) {
  const trace = { restores: 0, hostSeat: null, selfSeat: null };
  traces.set(page, trace);
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => report.errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    if (interrupted.has(page.context()) && m.text().includes('ws://127.0.0.1:' + server.port + '/ws')
      && m.text().endsWith('net::ERR_INTERNET_DISCONNECTED')) {
      report.expectedOfflineErrors++;
      return;
    }
    report.errors.push(m.text());
  });
  page.on('websocket', (ws) => {
    ws.on('framesent', ({ payload }) => {
      if (JSON.parse(String(payload)).type === 'RECONNECT') trace.restores++;
    });
    ws.on('framereceived', ({ payload }) => {
      const { type, room } = JSON.parse(String(payload));
      if (type !== 'STATE') return;
      trace.hostSeat = room.hostSeat;
      trace.selfSeat = room.selfSeat;
    });
  });
}

async function open(invite, mobile = false) {
  const context = await browser.newContext(mobile
    ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
    : { viewport: { width: 1440, height: 880 } });
  context.on('page', observe);
  const page = await context.newPage();
  await silentPage(page);
  await page.goto(invite ? base + '/?room=' + invite : base);
  await connected(page);
  return page;
}

async function create(page, name) {
  await page.locator('#ds-name').fill(name);
  await button(page, '创建好友房').click();
  const code = await page.getByTestId('room-code').innerText();
  assert.equal(roomParam(page), code);
  return code;
}

async function joinAndReady(page, code, name) {
  await expect(page.locator('#ds-code')).toHaveValue(code);
  await page.locator('#ds-name').fill(name);
  await button(page, '凭码入桌').click();
  await expect(page.getByTestId('room-code')).toHaveText(code);
  await button(page, '我准备好了').click();
  await expect(button(page, '取消准备')).toBeVisible();
}

// The UI normally leaves first. A separate browser socket checks that a failed
// direct JOIN is atomic and a successful one releases exactly the previous seat.
async function checkAtomicJoin(page, a, b) {
  const result = await page.evaluate(async ([source, target]) => {
    const socket = new WebSocket('ws://' + location.host + '/ws');
    try {
      await new Promise((resolve, reject) => {
        socket.onopen = resolve;
        socket.onerror = reject;
      });
      const request = (value, expected) => new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('No reply to ' + value.type)), 3000);
        socket.onmessage = ({ data }) => {
          const message = JSON.parse(data);
          if (message.type === 'WELCOME') return;
          clearTimeout(timer);
          if (message.type === expected) resolve(message.room);
          else reject(new Error(value.type + ' returned ' + message.type));
        };
        socket.send(JSON.stringify(value));
      });
      const join = (code, expected) => request({ type: 'JOIN', code, name: '换桌客' }, expected);
      await join(source, 'STATE');
      await join('000000', 'ERROR');
      const before = await request({ type: 'READY', ready: true }, 'STATE');
      const after = await join(target, 'STATE');
      await request({ type: 'LEAVE' }, 'LEFT');
      return [before.code, before.members.find((s) => s.seat === before.selfSeat).ready, after.code];
    } finally {
      socket.close();
    }
  }, [a, b]);
  assert.deepEqual(result, [a, true, b]);
  await expect.poll(health).toMatchObject({ rooms: 2, connections: 2 });
  report.checks.push('Failed JOIN retained the original seat, successful JOIN switched tables');
}

async function checkTransfers(host, code, pace) {
  const title = pace === 'fast' ? '极速快桌' : '标准紧凑';
  const seat = (page, n) => page.locator('.seat-slot').nth(n - 1);
  const opponent = (page, n) => page.locator('.opp-card[data-seat="' + n + '"]');
  await host.locator('.pace-btn').filter({ hasText: title }).click();
  const heir = await open(code);
  await joinAndReady(heir, code, '接班人');
  const third = await open(code, true);
  await joinAndReady(third, code, '守桌人');
  await expect(third.locator('.pace-btn[aria-pressed=true]')).toContainText(title);
  await expect(button(host, '开始开局')).toBeEnabled();

  const started = Date.now();
  await changeNetwork(host, true);
  await expect(host.locator('.network-banner')).toBeVisible();
  await expect(seat(heir, 1)).toContainText('回座中');
  await expect(button(heir, '开始开局')).toBeVisible({ timeout: 21_000 });
  const lobbyMs = Date.now() - started;
  assert(lobbyMs >= 14_500, 'Host changed before the grace period ended');
  await expect(seat(heir, 1)).toContainText('空席');
  await expect(seat(heir, 2)).toContainText('桌主');
  await screenshot(heir, pace + '-lobby-transfer');

  await changeNetwork(host, false);
  assert(await session(host) === null, 'Expired lobby session retained');
  assert.equal(roomParam(host), null);
  await host.goto(base + '/?room=' + code);
  await joinAndReady(host, code, '回桌客');
  await button(heir, '开始开局').click();
  await expect(host.locator('main.table-layout')).toHaveAttribute('data-seat', '1');
  await button(heir, '离桌').click();
  await expect(button(heir, '创建好友房')).toBeEnabled();
  assert(await session(heir) === null, 'Explicit leave retained the old session');
  assert.equal(roomParam(heir), null);
  await expect(opponent(third, 2)).toContainText('AI');
  assert.equal(traces.get(third).hostSeat, 1);

  const beforeDrop = await session(host);
  const disconnected = Date.now();
  await changeNetwork(host, true);
  await expect(opponent(third, 1)).toContainText('回座中');
  await expect(opponent(third, 1)).toContainText('托管中', { timeout: 21_000 });
  const gameMs = Date.now() - disconnected;
  assert(gameMs >= 14_500, 'AI took the seat before the grace period ended');
  assert.equal(traces.get(third).hostSeat, 3);
  await screenshot(third, pace + '-managed');
  await changeNetwork(host, false);
  assert(beforeDrop && beforeDrop === await session(host), 'Failed to recover the original session');
  await expect(opponent(third, 1)).not.toContainText(/回座中|托管中|AI/);
  assert.equal(traces.get(host).hostSeat, 3);
  assert.equal(traces.get(host).selfSeat, 1);
  await button(host, '离桌').click();
  await expect(button(host, '创建好友房')).toBeEnabled();
  await button(third, '离桌').click();
  await expect(button(third, '创建好友房')).toBeEnabled();
  report.checks.push({ pace, lobbyMs, gameMs, explicitLeave: true, restoredManagedSeat: true });
}

try {
  browser = await chromium.launch({ channel, headless: true });
  const first = await open();
  const a = await create(first, '甲桌主');
  const original = await open(a, true);
  await button(original, '返回主页').click();
  assert.equal(roomParam(original), null);
  const b = await create(original, '乙桌主');
  assert.notEqual(a, b);
  const saved = await session(original);
  await original.reload();
  await expect(original.getByTestId('room-code')).toHaveText(b);
  assert(saved && saved === await session(original), 'Reload failed to restore room B');
  assert.equal(roomParam(original), b);
  report.checks.push('Invitation A → create B → reload restored B');

  const restores = traces.get(original).restores;
  const popup = original.waitForEvent('popup');
  await original.evaluate(() => { window.open(location.href, '_blank'); });
  const duplicate = await popup;
  await expect(duplicate.getByTestId('room-code')).toHaveText(b);
  assert(await duplicate.evaluate(() => window.isolatedDestinations === 0 &&
    localStorage.getItem('ds.bgm') === 'off' && localStorage.getItem('ds.sfx') === 'off'),
    'Duplicate tab did not inherit the silent test context');
  await expect(button(original, '创建好友房')).toBeEnabled();
  assert(await session(original) === null, 'Replaced tab retained its session');
  assert.equal(roomParam(original), null);
  assert(saved === await session(duplicate), 'New tab did not recover the same seat');
  await screenshot(duplicate, 'duplicate-recovered');
  await checkAtomicJoin(first, a, b);
  await Promise.all([checkTransfers(first, a, 'standard'), checkTransfers(duplicate, b, 'fast')]);
  assert.equal(traces.get(original).restores, restores, 'Replaced tab tried to reclaim the seat');
  report.checks.push('Replaced tab never retried the old seat, including after two offline cycles');
  await expect.poll(health).toMatchObject({ rooms: 0, connections: 0 });
  assert.deepEqual(report.errors, []);
  report.passed = true;
} catch (error) {
  report.passed = false;
  report.failure = error.message;
  process.exitCode = 1;
  for (const [index, page] of [...traces.keys()].entries()) {
    if (!page.isClosed()) await screenshot(page, 'failed-' + index).catch(() => {});
  }
} finally {
  await browser?.close();
  await server.close();
  writeFileSync(join(out, 'session.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
}
