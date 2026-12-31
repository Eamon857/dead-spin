// Supplemental layout fixtures only. verify_multiplayer plays real games.
// Queue engine projections on an isolated socket so no bot or clock can
// change the stage while we inspect targets on small and short screens.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, webkit, expect } from '@playwright/test';
import { createGame, projectView } from '../dist-server/shared/engine.js';
import { startServer } from '../dist-server/server/index.js';
import { silentPage } from './silent_browser.mjs';

const out = join(process.env.DS_ACCEPTANCE_DIR || 'output/acceptance', 'stage');
const sizes = [
  [320, 568],
  [360, 800],
  [390, 844],
  [430, 932],
  [768, 1024],
  [1024, 768],
  [1366, 768],
  [1440, 880],
];
const results = [];
const members = Array.from('一二三四五六', (i, n) => ({
  seat: n + 1,
  name: i + '号霓虹地下赌场牌手',
  isBot: false,
  online: true,
  ready: true,
  managed: false,
}));

async function inspect(page, record, name, selectors) {
  await page.evaluate(async () => {
    await Promise.all(Array.from(document.images, (img) => img.decode()));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  const view = await page.evaluate((sel) => {
    const rect = (s) => document.querySelector(s)?.getBoundingClientRect();
    const selected = rect('.hand-row .selected'),
      hud = rect('.console-status');
    const bad = [];
    for (const button of document.querySelectorAll(sel)) {
      const { top, left, right, bottom, width, height } = button.getBoundingClientRect();
      const center = document.elementFromPoint(left + width * 0.5, top + height * 0.5);
      if (
        left < -1 ||
        right > innerWidth + 1 ||
        top < -1 ||
        bottom > innerHeight + 1 ||
        !button.contains(center)
      )
        bad.push([button.className, Math.round(left), Math.round(right), Math.round(bottom)]);
    }
    return {
      size: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
      bad,
      // Phones have a strip above the hand. Desktops have a side rail.
      gap: selected && hud && Math.max(selected.top - hud.bottom, selected.left - hud.right),
      art: Array.from(document.querySelectorAll('.sprite')).filter(
        (x) => getComputedStyle(x).display !== 'none' && (!x.clientWidth || !x.clientHeight),
      ).length,
      silent:
        !window.isolatedDestinations &&
        localStorage.getItem('ds.bgm') === 'off' &&
        localStorage.getItem('ds.sfx') === 'off',
    };
  }, selectors);
  record.checks[name] = view;
  if (view.bad.length || view.size[0] > record.width || view.art || view.gap < 0 || !view.silent) {
    record.errors.push({ name, ...view });
  }
  if (record.width === 390 || record.width === 1366 || record.errors.length) {
    await page.screenshot({
      path: join(out, [record.engine, record.width, name].join('-') + '.png'),
      fullPage: true,
    });
  }
}

async function run(browser, record, url) {
  const { width, height } = record;
  const mobile = width <= 768;
  const page = await browser.newPage({
    viewport: { width, height },
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion: 'reduce',
  });
  page.on('pageerror', (e) => record.errors.push(e.message));
  page.setDefaultTimeout(5000);
  await silentPage(page);
  let send;
  await page.routeWebSocket('**/ws', (socket) => {
    send = (data) => socket.send(JSON.stringify(data));
    socket.onMessage((raw) => {
      if (JSON.parse(String(raw)).type === 'PING') send({ type: 'PONG' });
    });
  });
  try {
    await page.goto(url);
    await page.locator('#ds-name').waitFor();
    for (let n = 0; !send && n < 30; n++) await page.waitForTimeout(50);
    const game = createGame(members, 47);
    game.round = 5;
    game.redLight = true;
    game.modifier = 'HIGH_STAKES';
    const [me, ...others] = game.players;
    for (const p of game.players) {
      p.chips = 1130;
      p.bullets = 5;
      p.vest = true;
      p.items = ['SWAP', 'DOUBLE_BARREL'];
      if (p !== me) {
        p.committed = p.hand.splice(0, 3);
        p.claimedAmount = 8;
      }
    }
    const render = async (phase) => {
      game.phase = phase;
      const serverNow = Date.now();
      send({
        type: 'STATE',
        room: {
          code: 'AS9ALF',
          hostSeat: 2,
          selfSeat: 1,
          matchId: 1,
          serverNow,
          pace: 'standard',
          members,
          game: projectView(game, 1, phase === 'GAME_OVER' ? null : serverNow + 18_000),
        },
      });
      await expect(page.locator('main.table-layout')).toHaveAttribute('data-phase', phase);
    };
    const tap = async (s) => page.locator(s).first()[mobile ? 'tap' : 'click']();
    const tools = '.table-tools button, .sticker-bar button';
    const table = tools + ', .opp-card:enabled, .action-dock button:enabled';
    await render('COMMIT');
    await tap('.hand-row button');
    await expect(page.locator('.hand-row .selected')).toHaveCount(1);
    await inspect(page, record, 'deal', table + ', .hand-row button, .claim-num');
    me.committed = me.hand.splice(0, 2);
    me.claimedAmount = 7;
    await render('DECIDE');
    // Tapping the face-down pile or the quoted price should both select its owner.
    await tap('.opp-card .claim-chip');
    await expect(page.locator('.aim-line path')).toHaveAttribute('d', /^M/);
    await inspect(page, record, 'aim', table + ', .item-btn:enabled');
    await tap('.item-btn[data-item="SWAP"]');
    await inspect(page, record, 'swap', table + ', .hand-row button, .own-pledge button');
    me.items = [];
    me.shopOffers = ['VEST', 'DOUBLE_BARREL', 'UV_LENS'];
    await render('SHOP');
    await inspect(page, record, 'market', tools + ', .market button');
    me.alive = false;
    me.eliminatedRound = 5;
    game.ghostOptions = ['MIN_TWO', 'HIGH_STAKES'];
    await render('GHOST_VOTE');
    await inspect(page, record, 'vote', tools + ', .ballot button');
    me.ghostPeek = { targetSeat: 2, cardIndex: 0, card: others[0].committed[0] };
    await render('DECIDE');
    await inspect(page, record, 'ghost', table);
    game.winnerSeats = [2, 3, 4, 5, 6];
    game.winReason = '并列';
    await render('GAME_OVER');
    await inspect(page, record, 'tie', '.gameover-card button');
    if (width === 390) {
      // No delays: the first tap must not be lost while the final card
      // is still travelling from the deck in the staggered deal.
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      me.alive = true;
      me.eliminatedRound = null;
      me.hand.push(...me.committed.splice(0));
      me.claimedAmount = null;
      for (let round = 1; round <= 6; round++) {
        game.round = round;
        await render('COMMIT');
        const last = page.locator('.hand-row button').last();
        await last.tap();
        await expect(last).toHaveAttribute('aria-pressed', 'true');
        await render('SHOP');
      }
      record.earlyTaps = 6;
    }
  } finally {
    await page.close();
  }
}

await mkdir(out, { recursive: true });
const server = await startServer(0, '127.0.0.1');
try {
  for (const kind of [chromium, webkit]) {
    const browser = await kind.launch(
      kind === chromium ? { channel: process.env.PW_CHANNEL || 'chrome' } : {},
    );
    try {
      for (const [width, height] of sizes) {
        if (kind === webkit && width > 768) continue;
        const record = { engine: kind.name(), width, height, checks: {}, errors: [] };
        results.push(record);
        try {
          await run(browser, record, 'http://127.0.0.1:' + server.port);
        } catch (e) {
          record.errors.push(String(e));
        }
        console.log(
          record.engine,
          width,
          record.errors.length ? JSON.stringify(record.errors) : 'stage passed',
        );
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
  await writeFile(join(out, 'results.json'), JSON.stringify(results, null, 2));
}
assert.ok(
  results.every((r) => !r.errors.length),
  'One or more stage checks failed',
);
