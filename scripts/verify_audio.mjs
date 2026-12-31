// Run after the production build. Uses real media playback and Web Audio
// scheduling. Mobile emulation does not replace physical iOS/Android testing.
import { isolateAudioOutput } from './silent_browser.mjs';
import assert from 'node:assert/strict';
import { chromium, devices, webkit } from '@playwright/test';
import { startServer } from '../dist-server/server/index.js';
import { createGame, projectView, resolveShowdown } from '../dist-server/shared/engine.js';
import { showdownTiming } from '../dist-server/shared/timing.js';

function observeAudio() {
  const log = window.audioLog = { effects: [], frames: [], loops: 0 };
  window.AudioContext = class extends AudioContext {
    constructor(...args) {
      super(...args);
      log.context = this;
    }
  };
  window.Audio = class extends Audio {
    constructor(...args) {
      super(...args);
      this.defaultMuted = this.muted = true;
      log.music = this;
      let previous = 0;
      this.addEventListener('timeupdate', () => {
        if (previous > this.duration - 2 && this.currentTime < 2) log.loops++;
        previous = this.currentTime;
      });
    }
  };

  // Identify the foley by the filter Q on each noise source. Record actual
  // scheduling calls, including delayed ticks, without replacing the player.
  const proto = AudioBufferSourceNode.prototype;
  const connect = proto.connect;
  const start = proto.start;
  proto.connect = function (target, ...args) {
    this.filter = target;
    return connect.call(this, target, ...args);
  };
  proto.start = function (when, ...args) {
    const q = this.filter?.Q?.value.toFixed(2);
    const name = { '4.20': 'spin', '0.65': 'BANG', '2.50': 'VEST', '3.20': 'CLICK' }[q];
    const time = performance.now();
    if (name) log.effects.push({ name, time, due: time + 1000 * (when - this.context.currentTime) });
    return start.call(this, when, ...args);
  };

  new MutationObserver(() => {
    const node = document.querySelector('.revolver-overlay');
    if (!node) return;
    const shot = Number(node.dataset.shot);
    const result = node.dataset.result || 'spin';
    const prev = log.frames.at(-1);
    if (prev?.shot === shot && prev.result === result) return;
    const rotor = node.querySelector('.cylinder-rotor');
    const style = getComputedStyle(rotor);
    const matrix = new DOMMatrixReadOnly(style.transform);
    log.frames.push({
      shot, result, time: performance.now(),
      angle: Math.atan2(matrix.b, matrix.a) * 180 / Math.PI,
      duration: parseFloat(style.animationDuration) * 1000,
      text: node.querySelector('.verdict-stamp').textContent,
    });
  }).observe(document, {
    childList: true, subtree: true, attributes: true, attributeFilter: ['data-result', 'data-shot'],
  });
}

async function checkPlayback(page, url) {
  await page.goto(url);
  // The tutorial action stays disabled until the real room socket opens.
  await page.locator('.casino-shell[data-status="connected"]').waitFor({ timeout: 45_000 });
  const tap = (name) => page.getByRole('button', { name }).tap();
  await tap('60 秒上手教程');
  await page.waitForFunction(() => {
    const { context, music } = window.audioLog;
    return context?.state === 'running' && music?.currentTime > 0.1 &&
      music.loop && Number.isFinite(music.duration);
  });
  assert.ok(await page.evaluate(() => audioLog.music.muted && audioLog.music.volume === 0 &&
    window.isolatedDestinations > 0), 'native media and Web Audio must have silent outputs');
  // Simulate a page lifecycle interruption without changing OS audio settings.
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await page.waitForFunction(() => audioLog.music.paused && audioLog.context.state !== 'running');
  await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
  await page.waitForFunction(() => !audioLog.music.paused && audioLog.context.state === 'running');
  // Play through three full loop boundaries. A media element can report
  // paused=false even though its clock has stalled at the end of the MP3.
  await page.waitForFunction(() => audioLog.loops >= 3 && audioLog.music.currentTime > 0.25,
    null, { timeout: 170_000 });
  console.log('Completed natural loops:', await page.evaluate(() => audioLog.loops));
  await tap('配乐开');
  await tap('音效开');
  assert.equal(await page.evaluate(() => audioLog.music.paused), true);
  await page.reload();
  await page.getByRole('button', { name: '音效关' }).waitFor();
  await page.getByRole('button', { name: '配乐关' }).waitFor();
  await page.locator('.hand-row .interactive').first().tap();
  assert.equal(await page.evaluate(() => !audioLog.music && !audioLog.context), true);
  await tap('配乐关');
  await tap('音效关');
  await page.waitForFunction(() => audioLog.context?.state === 'running' && audioLog.music?.currentTime > 0.1);
}

// Use the engine to supply reproducible six-seat reports. A separate socket
// fixture controls only the timing of snapshots, not the production game.
function report(count) {
  const seats = Array.from({ length: 6 }, (_, i) => ({ seat: i + 1, name: '试桌' + (i + 1) }));
  const game = createGame(seats, 47);
  game.phase = 'DECIDE';
  for (const p of game.players) {
    p.committed = [p.hand.pop()];
    p.claimedAmount = 9;
    p.decision = count < 6 && p.seat > count ? { kind: 'HOLD' } : { kind: 'ACCUSE', targetSeat: p.seat % 6 + 1, doubleBarrel: p.seat <= count - 6 };
    p.vest = [2, 3, 4].includes(p.seat);
    if ([2, 5].includes(p.seat)) p.bullets = 6;
  }
  resolveShowdown(game);
  assert.equal(game.showdown.pulls.length, count);
  return game;
}

async function checkShots(page, url) {
  let socket;
  await page.routeWebSocket('**/ws', (ws) => {
    socket = ws;
    ws.onMessage((raw) => {
      if (JSON.parse(raw).type === 'PING') ws.send(JSON.stringify({ type: 'PONG' }));
    });
  });
  await page.goto(url);
  await page.locator('#ds-name').tap();
  await page.waitForFunction(() => audioLog.context?.state === 'running');

  assert.ok(await page.evaluate(() => window.isolatedDestinations > 0), 'Web Audio output was not isolated');
  for (const count of [1, 2, 6, 9]) {
    const game = report(count);
    const { shotMs, verdictMs, durationMs } = showdownTiming(count, game.showdown.accusations.length);
    const end = Date.now() + durationMs;
    const send = (matchId, endsAt) => socket.send(JSON.stringify({
      type: 'STATE',
      room: {
        code: 'ABC123', matchId, serverNow: Date.now(), hostSeat: 1, selfSeat: 1,
        pace: 'standard', tutorial: false, members: game.players.map(({ seat, name }) => (
          { seat, name, online: true, ready: true, isBot: false, managed: false }
        )), game: projectView(game, 1, endsAt),
      },
    }));
    await page.evaluate(() => { audioLog.frames.length = audioLog.effects.length = 0; });
    send(count, end);
    const modal = page.locator('.revolver-overlay');
    await modal.waitFor();
    // Fresh object identities from a second snapshot must not restart a spin.
    await page.waitForTimeout(260);
    send(count, end);
    await modal.waitFor({ state: 'detached', timeout: durationMs });
    const { frames, effects } = await page.evaluate(() => (
      { frames: audioLog.frames, effects: audioLog.effects }
    ));
    // The first effect is scheduled after React paints the modal. On a busy
    // runner that can be several frames after the DOM observer saw the spin.
    // A verdict ends one scheduling batch, including all its delayed ticks.
    const verdicts = effects.filter((event) => event.name !== 'spin');
    assert.equal(frames.length, 2 * count, JSON.stringify(frames));
    assert.equal(verdicts.length, count, JSON.stringify(effects));
    let nextEffect = 0;
    for (const [index, shot] of game.showdown.pulls.entries()) {
      const [spin, stamp] = frames.slice(index * 2, index * 2 + 2);
      const result = shot.vestBlocked ? 'VEST' : shot.fired ? 'BANG' : 'CLICK';
      assert.deepEqual([spin.shot, spin.result, stamp.result], [index + 1, 'spin', result]);
      assert.equal(verdicts[index].name, result);
      const error = (stamp.angle + shot.chamberIndex * 60 + 540) % 360 - 180;
      assert.ok(Math.abs(error) < 1, 'firing pin did not line up with the server chamber');
      if (shot.vestSaved && !shot.vestBlocked) assert.match(stamp.text, /马甲已消耗/);
      assert.ok(Math.abs(spin.duration - verdictMs) < 1);
      const verdictAt = effects.indexOf(verdicts[index], nextEffect);
      const ticks = effects.slice(nextEffect, verdictAt);
      const detail = JSON.stringify({
        engine: page.context().browser().browserType().name(), count, shot: index + 1,
        spin, stamp, ticks, verdict: verdicts[index],
      });
      assert.ok(Math.abs(stamp.time - verdicts[index].time) < 120, 'verdict out of sync: ' + detail);
      assert.ok(ticks.length > 0 && ticks.length <= 10, 'unexpected spin audio count: ' + detail);
      assert.ok(ticks.every((tick) => tick.name === 'spin' && tick.due <= stamp.time + 20),
        'late ratchet tick: ' + detail);
      nextEffect = verdictAt + 1;
    }
    assert.equal(nextEffect, effects.length, 'unexpected audio after last verdict: ' + JSON.stringify(effects.slice(nextEffect)));
    if (count === 9) {
      // Re-enter on shot four. Simulate a mobile tab suspension over shot
      // five, then deliberately skip and deliver another fresh snapshot.
      const lateEnd = Date.now() + durationMs - 3 * shotMs;
      send(10, lateEnd);
      await page.locator('.revolver-overlay[data-shot="4"]').waitFor({ timeout: shotMs });
      await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { value: true, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      const previous = await page.evaluate(() => audioLog.frames.length);
      await page.waitForTimeout(2 * shotMs + 80);
      await page.evaluate(() => {
        delete document.hidden;
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await page.locator('.revolver-overlay[data-shot="6"]').waitFor({ timeout: shotMs });
      assert.equal(await page.evaluate((i) => audioLog.frames[i].shot, previous), 6);
      await page.getByRole('button', { name: '跳过动画' }).tap();
      send(10, lateEnd);
      await page.waitForTimeout(shotMs);
      assert.equal(await modal.count(), 0);
    }
  }
}

async function verify(kind, device, url) {
  const browser = await kind.launch(kind === chromium ? { channel: process.env.PW_CHANNEL || 'chrome' } : {});
  try {
    const errors = [];
    const run = async (check) => {
      const page = await browser.newPage({
        ...devices[device], viewport: { width: 390, height: 844 }, deviceScaleFactor: 1,
      });
      page.on('pageerror', (e) => errors.push(e.message));
      page.setDefaultTimeout(30_000);
      await page.addInitScript(isolateAudioOutput);
      await page.addInitScript(observeAudio);
      console.log(kind.name(), browser.version(), check.name, 'started');
      try {
        await check(page, url);
        console.log(kind.name(), browser.version(), check.name, 'passed');
      } finally {
        await page.close();
      }
    };
    // On a software-rendered Linux runner, four simultaneous animation loops
    // contend for CPU with the very timers being measured. Test one at a time.
    if (process.env.CI) {
      await run(checkShots);
      await run(checkPlayback);
    } else await Promise.all([run(checkPlayback), run(checkShots)]);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}

const server = await startServer(0, '127.0.0.1');
try {
  const url = 'http://127.0.0.1:' + server.port;
  if (process.env.CI) {
    await verify(webkit, 'iPhone 13', url);
    await verify(chromium, 'Pixel 7', url);
  } else await Promise.all([verify(chromium, 'Pixel 7', url), verify(webkit, 'iPhone 13', url)]);
} finally {
  await server.close();
}
