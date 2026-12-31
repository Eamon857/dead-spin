// Production browser regression. The network is observed, never patched.
// All moves (including rematches) use normal touch or mouse input.
import { silentPage } from './silent_browser.mjs';
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { startServer } from '../dist-server/server/index.js';

const count = Number(process.argv[2] || 6);
assert.ok([3, 4, 5, 6].includes(count));
const seats = Array.from({ length: count }, (_, i) => i);
const names = ['红桃队长', '小七', '橘子汽水', '猫老板', '晚风', '地下赌场首席吹牛选手'].slice(0, count);
const out = (process.env.DS_ACCEPTANCE_DIR || 'output/acceptance') + '/table-' + count;
mkdirSync(out, { recursive: true });
const results = { names, trace: [], matches: [], outages: [], screens: [], errors: [], actions: {}, items: {} };
const pages = [], rooms = [], updates = seats.map(() => 0);
const mobile = (i) => i % 2 === 0 || i === 5;
const game = (i = 0) => rooms[i]?.game;
const self = (i) => game(i).self;
const loc = (i, selector) => pages[i].locator(selector);
const opp = (i, j) => loc(i, '.opp-card[data-seat="' + (j + 1) + '"]');
const all = (list, fn) => Promise.all(list.map(fn));
const tap = (i, target) => (typeof target === 'string' ? loc(i, target) : target)[mobile(i) ? 'tap' : 'click']();
const button = (i, name) => tap(i, pages[i].getByRole('button', { name, exact: true }));
const issue = (i, msg) => results.errors.push({ seat: i + 1, msg });
const record = (map, key) => { map[key] = (map[key] || 0) + 1; };
const seen = new Set();
const offline = new Set();
results.expectedOfflineErrors = 0;
async function wait(predicate, timeout = 6000) {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeout) throw Error('Timeout waiting for ' + predicate);
    await sleep(30);
  }
}
async function screen(i, label) {
  const page = pages[i];
  const file = label + '-' + (mobile(i) ? 'phone' : 'desktop') + '.png';
  const layout = await page.evaluate(() => {
    const dom = (s) => document.querySelector(s);
    const rect = (s) => {
      const r = dom(s)?.getBoundingClientRect();
      return r && [r.x, r.y, r.width, r.height].map(Math.round);
    };
    return {
      view: [innerWidth, innerHeight], page: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
      scrollY, action: rect('.action-dock button'), claim: rect('.claim-num'), sticker: rect('.sticker-btn'),
      phase: dom('main')?.dataset.phase, round: dom('main')?.dataset.round,
    };
  });
  results.screens.push({ file, seat: i + 1, ...layout });
  // Capture the readable, settled state rather than a transparent first
  // frame. The separate MutationObserver still verifies every verdict live.
  await page.screenshot({ path: out + '/' + file, animations: 'disabled', timeout: 4500 });
  assert.ok(layout.page[0] <= layout.view[0] + 1, file + ' too wide');
}
const pair = (tag) => all([0, 1], (i) => screen(i, tag));

async function openSeat(browser, i, url) {
  const context = await browser.newContext({
    viewport: mobile(i) ? { width: 390, height: 844 } : { width: 1440, height: 880 },
    isMobile: mobile(i), hasTouch: mobile(i), deviceScaleFactor: 1,
  });
  const p = pages[i] = await context.newPage();
  await silentPage(p);
  p.setDefaultTimeout(5500);
  // Read rendered verdicts separately from the authoritative WS report.
  await p.addInitScript(() => {
    window.stamps = [];
    new MutationObserver(() => {
      const overlay = document.querySelector('.revolver-overlay');
      if (!overlay?.dataset.result) return;
      const { match, round } = document.querySelector('main').dataset;
      const { shot, result } = overlay.dataset;
      const key = [Number(match), Number(round), Number(shot), result].join('/');
      if (window.stamps.at(-1) !== key) window.stamps.push(key);
    }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-result'] });
  });
  p.on('pageerror', (e) => issue(i, e.message));
  p.on('console', (m) => {
    if (m.type() !== 'error') return;
    if (offline.has(i) && m.text().includes('ws://127.0.0.1:' + server.port + '/ws') &&
      m.text().endsWith('net::ERR_INTERNET_DISCONNECTED')) results.expectedOfflineErrors++;
    else issue(i, m.text());
  });
  p.on('response', (r) => { if (r.status() >= 400) issue(i, r.status() + ' ' + r.url()); });
  p.on('websocket', (socket) => {
    socket.on('framesent', ({ payload }) => {
      const { type, action } = JSON.parse(String(payload));
      record(results.actions, action?.type || type);
      if (action?.type === 'USE_ITEM') record(results.items, action.item);
      if (action?.doubleBarrel) record(results.items, 'DOUBLE_BARREL');
    });
    socket.on('framereceived', ({ payload }) => {
      const { type, room, text } = JSON.parse(String(payload));
      if (type === 'ERROR') issue(i, text);
      if (type !== 'STATE') return;
      rooms[i] = room;
      updates[i]++;
      const g = room.game;
      if (g?.players.some((p) => p.hand || p.items || p.committed || p.peeks || p.decision || p.ghostPeek)) issue(i, 'private projection');
      if (g?.phase === 'COMMIT' && g.players.some((p) => p.claimedAmount !== null)) issue(i, 'early price');
      if (g && g.phase !== 'GAME_OVER' && g.players.some((p) => p.seat !== i + 1 && Object.values(p.stats).some(Boolean))) {
        issue(i, 'early statistics');
      }
    });
  });
  await p.goto(url);
  await loc(i, '#ds-name').fill(names[i]);
}

async function outage(i, long) {
  const ctx = pages[i].context();
  const ids = () => [...self(i).hand, ...self(i).committed].map((c) => c.id).sort();
  const before = ids();
  const locked = self(i).hasCommitted;
  const quote = self(i).claimedAmount;
  const label = long ? 'host' : locked ? 'quoted' : 'short';
  offline.add(i);
  const start = Date.now();
  await ctx.setOffline(true);
  const other = 1;
  await wait(() => !rooms[other].members[i].online);
  await loc(i, '.casino-content[inert]').waitFor();
  await screen(i, label + '-offline');
  if (long) {
    await wait(() => rooms[other].hostSeat === 2 && rooms[other].members[i].managed, 20000);
    await wait(() => game(other).players[i].hasCommitted);
    await screen(other, 'takeover');
  } else await sleep(1800);
  const offlineMs = Date.now() - start;
  const prev = updates[i];
  await ctx.setOffline(false);
  await wait(() => updates[i] > prev && seats.every((j) => rooms[j].members[i].online && !rooms[j].members[i].managed));
  await loc(i, '[data-status="connected"] .table-layout').waitFor();
  offline.delete(i);
  assert.equal(rooms[i].selfSeat, i + 1);
  assert.equal(rooms[i].hostSeat, long ? 2 : 1);
  assert.equal(self(i).hasCommitted, long || locked);
  assert.deepEqual(ids(), before);
  if (locked) {
    assert.equal(quote, 9);
    assert.equal(self(i).claimedAmount, quote);
    assert.ok(seats.every((j) => game(j).players[i].claimedAmount === quote));
  }
  await screen(i, label + '-returned');
  results.outages.push({ seat: i + 1, offlineMs, hostAfter: rooms[i].hostSeat, sameCards: true, verifiedQuote: quote, managedCommit: long });
  console.log('restored', results.outages.at(-1));
}

async function commit(live, g, match) {
  if (match === 1 && g.round === 1) await outage(2, false);
  if (match === 2 && g.round === 1) await outage(0, true);
  const pending = live.filter((i) => !self(i).hasCommitted);
  const first = g.round === 1;
  await all(pending, async (i) => {
    const cards = self(i).hand.map((c, index) => ({ index, kind: c.kind }));
    const order = ['REAL', 'WILD', 'FAKE', 'BOMB'];
    cards.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
    for (const c of cards.slice(0, g.modifier === 'MIN_TWO' ? 2 : 1)) {
      await tap(i, loc(i, '.hand-row button').nth(c.index));
    }
    // In the first game, six one-card $9 bluffs guarantee six independent pulls.
    if (first && match === 1) await tap(i, loc(i, '.claim-num').last());
  });
  const submit = (i) => tap(i, '.action-dock .btn-gold');
  if (first && match === 1) {
    await sleep(250);
    {
      const gap = await pages[0].evaluate(() =>
        document.querySelector('.hand-row .selected').getBoundingClientRect().top -
        document.querySelector('.console-status').getBoundingClientRect().bottom);
      assert.ok(gap >= 0, 'lifted card obscures the bullet counter');
      results.mobileGap = gap;
    }
    await pair('01-claim');
    const other = pending.pop();
    await submit(other);
    await wait(() => game().players[other].hasCommitted);
    await loc(0, '.opp-card[data-seat="' + (other + 1) + '"] .locked').waitFor();
    assert.equal(await loc(0, '.claim-num[aria-pressed=true]').innerText(), '$9');
  }
  await all(pending, submit);
}

async function decide(live, dead, g, match) {
  const first = g.round === 1 && match === 1;
  if (first) {
    assert.ok(seats.every((i) => game(i).players.every((p) => p.claimedAmount === 9)));
    await pair('02-prices');
    if (count === 6) await outage(2, false);
    await tap(0, opp(0, 2));
    await button(0, '这货在演');
    await button(1, '拍桌施压');
    await wait(() => game(2).phase === 'DECIDE');
    await all(seats, (i) => loc(i, '.net-effects').getByText('小七 拍了拍桌子！').waitFor());
    assert.match(await loc(2, '.my-sticker').innerText(), /红桃队长.*这货在演/);
    await loc(1, '.sticker-pop').waitFor();
    await sleep(350);
    await screen(2, '03-target');
  }
  if (dead.length && !seen.has('peek')) {
    const i = dead.find(mobile) ?? dead[0];
    const peek = self(i).ghostPeek;
    assert.ok(peek);
    await loc(i, '.peek-badge').waitFor();
    await tap(i, opp(i, peek.targetSeat - 1));
    await button(i, '暗庄报信：必假');
    await loc(peek.targetSeat - 1, '.my-sticker').waitFor();
    await screen(i, 'ghost-peek');
    if (mobile(i)) seen.add('peek');
  }
  // Targeted items are resolved in order so a newly full cylinder is never selected.
  for (const [k, i] of live.entries()) {
    const item = loc(i, '.item-btn:enabled:not([data-item="DOUBLE_BARREL"])').first();
    if (await item.count()) {
      const id = await item.getAttribute('data-item');
      const j = live.find((j) => j !== i && (id !== 'LOAD_FOE' || self(j).bullets < 6));
      if (id === 'LOAD_FOE' && j === undefined) continue;
      await tap(i, item);
      if (id === 'UV_LENS' || id === 'LOAD_FOE') await tap(i, opp(i, j));
      if (id === 'SWAP') await tap(i, loc(i, '.hand-row button').first());
      await wait(() => self(i).usedItemThisRound);
    }
    const barrel = loc(i, '.item-btn:enabled[data-item="DOUBLE_BARREL"]').first();
    if (await barrel.count()) await tap(i, barrel);
    await tap(i, opp(i, live[(k + 1) % live.length]));
  }
  if (!seen.has('items') && Object.keys(results.items).length) {
    await pair('item-effects');
    seen.add('items');
  }
  await all(live, (i) => tap(i, '.action-dock .btn-crimson'));
}

async function showdown(g, match, log) {
  const shots = g.showdown.pulls;
  const complete = g.round === 1 && shots.length > 0;
  log.pulls = shots.map((s) => [s.seat, s.vestBlocked ? 'VEST' : s.fired ? 'BANG' : 'CLICK']);
  if (complete) {
    if (match === 1) {
      assert.equal(shots.length, count);
      await loc(0, '.revolver-overlay[data-shot="2"]:not([data-result=""])').waitFor({ timeout: 8000 });
      await pair('04-second-shot');
      await loc(0, '.revolver-overlay[data-shot="' + count + '"]:not([data-result=""])').waitFor({ timeout: 14000 });
      await pair('05-last-shot');
    }
    const expected = log.pulls.map(([, result], k) => [match, g.round, k + 1, result].join('/'));
    log.rendered = await all(seats, async (i) => {
      await loc(i, '.revolver-overlay').waitFor({ state: 'detached', timeout: 19000 });
      const actual = await pages[i].evaluate((id) => window.stamps.filter((s) => s.startsWith(id + '/1/')), match);
      assert.deepEqual(actual, expected, 'rendered shot sequence at seat ' + (i + 1));
      return actual;
    });
  } else if (shots.length) await all(seats, (i) => button(i, '跳过动画'));
  log.continueBottom = await all(seats, async (i) => {
    const next = loc(i, '.showdown-grid .btn-gold');
    await next.waitFor();
    const bottom = await next.evaluate((el) => el.getBoundingClientRect().bottom);
    assert.ok(bottom > 0 && bottom <= pages[i].viewportSize().height, 'continue outside first screen');
    assert.equal(await loc(i, '.shot-strip li').count(), shots.length);
    return Math.round(bottom);
  });
  if (g.round === 1) {
    await pair('06-receipt-' + match);
    if (match === 1) {
      await tap(0, '.round-details summary');
      await loc(0, '.round-details[open] .showdown-card').first().waitFor();
      await sleep(500);
      await screen(0, '07-uv');
    }
  }
  await all(seats, (i) => button(i, '继续下一拍'));
}

async function play(match, roomCode) {
  const started = Date.now();
  for (let step = 0; step < 40; step++) {
    const g = game();
    const { round, phase } = g;
    await wait(() => seats.every((i) => rooms[i].matchId === match && game(i)?.round === round && game(i).phase === phase));
    await all(seats, (i) => loc(i, 'main[data-phase="' + phase + '"][data-round="' + round + '"][data-match="' + match + '"]').waitFor());
    assert.ok(seats.every((i) => rooms[i].code === roomCode && rooms[i].selfSeat === i + 1 && self(i).name === names[i]));
    const live = seats.filter((i) => self(i).alive);
    const dead = seats.filter((i) => !self(i).alive);
    const log = { match, round, phase, alive: live.length, modifier: g.modifier };
    console.log(match, round, phase, live.length, g.showdown?.pulls.length ?? '');
    results.trace.push(log);
    if (phase === 'GAME_OVER') {
      const host = rooms[0].hostSeat;
      assert.equal(host, match === 1 ? 1 : 2);
      for (const i of seats) {
        assert.deepEqual(game(i).winnerSeats, g.winnerSeats);
        assert.equal(rooms[i].hostSeat, host);
        assert.equal(rooms[i].needsLobby, false);
        assert.ok(rooms[i].members.every((m) => !m.isBot && m.online && !m.managed));
        assert.equal(await loc(i, '.rank-item').count(), count);
        assert.equal(await loc(i, '.rank-item.winner').count(), g.winnerSeats.length);
        assert.equal(await loc(i, '.gameover-card .btn-gold').count(), i + 1 === host ? 1 : 0);
      }
      await pair('final-' + match);
      if (match === 3) {
        const guest = 2;
        await button(guest, '返回大厅');
        await wait(() => rooms[host - 1].needsLobby);
        await button(host - 1, '回原房补位');
        await loc(host - 1, '.code-value').waitFor();
        assert.equal(rooms[host - 1].code, roomCode);
        assert.equal(rooms[host - 1].members.length, count - 1);
        await pair('reopened');
        results.reopened = true;
      }
      results.matches.push({ match, round, host, winners: g.winnerSeats, reason: g.winReason, elapsedMs: Date.now() - started });
      if (match < 3) {
        await button(host - 1, '再来一局！');
        await wait(() => seats.every((i) => rooms[i].matchId === match + 1 && game(i)?.phase === 'COMMIT'));
        await loc(0, '.hand-row button').first().waitFor();
        await pair('rematch-' + (match + 1));
      }
      return;
    }
    if (phase === 'COMMIT') await commit(live, g, match);
    if (phase === 'DECIDE') await decide(live, dead, g, match);
    if (phase === 'SHOWDOWN') await showdown(g, match, log);
    if (phase === 'SHOP') {
      const buyers = live.filter((i) => !self(i).shopDone);
      if (!seen.has('shop')) {
        await screen(buyers.find(mobile) ?? buyers[0], 'shop');
        seen.add('shop');
      }
      await all(buyers, async (i) => {
        const choices = loc(i, '.shop-tile:enabled');
        if (await choices.count()) await tap(i, choices.first());
        else await button(i, '跳过 · 留着筹码');
      });
    }
    if (phase === 'GHOST_VOTE') {
      if (!seen.has('vote')) {
        await screen(dead.find(mobile) ?? dead[0], 'ghost-vote');
        if (dead.some(mobile)) seen.add('vote');
      }
      await all(dead, (i) => tap(i, loc(i, '.action-dock button').first()));
    }
    await wait(() => game().phase !== phase || game().round !== round);
  }
  throw Error('No final ranking');
}

const server = await startServer(0, '127.0.0.1');
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || 'chrome' });
try {
  results.browser = browser.version();
  await openSeat(browser, 0, 'http://127.0.0.1:' + server.port);
  await button(0, '创建好友房');
  await loc(0, '.code-value').waitFor();
  await tap(0, loc(0, '.pace-btn').first());
  const code = results.room = rooms[0].code;
  await all(seats.slice(1), (i) => openSeat(browser, i, pages[0].url()));
  for (const i of seats.slice(1)) {
    await button(i, '凭码入桌');
    await button(i, '我准备好了');
  }
  await wait(() => rooms[0].members.length === count && rooms[0].members.every((m) => m.ready));
  await pair('00-lobby');
  await button(0, '开始开局');
  await wait(() => game()?.phase === 'COMMIT');
  for (const n of [1, 2, 3]) await play(n, code);
  assert.equal(results.actions.PLAY_AGAIN, 3); // Two rematches, then one return to the lobby after a departure.
  assert.deepEqual(results.errors, []);
  results.passed = true;
  console.log('PASS', count, 'sessions', results.matches, results.actions, results.items);
} catch (e) {
  console.error(e, results.errors);
  process.exitCode = 1;
  results.failure = String(e);
  await Promise.allSettled(pages.map((p, i) => p.screenshot({ path: out + '/failure-' + (i + 1) + '.png' })));
} finally {
  writeFileSync(out + '/results.json', JSON.stringify(results, null, 2));
  await browser.close();
  await server.close();
}
