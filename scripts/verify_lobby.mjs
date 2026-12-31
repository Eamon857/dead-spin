// Run against the production build. Each phone gets its own cookies, session and socket.
import { silentPage } from './silent_browser.mjs';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, expect, webkit } from '@playwright/test';
import { startServer } from '../dist-server/server/index.js';

const out = join(process.cwd(), process.env.DS_ACCEPTANCE_DIR || 'output/acceptance', 'lobby');
const sizes = [[320, 568], [360, 800], [390, 844], [430, 932]];
const names = Array.from('一二三四五六七', (n) => n + '号霓虹地下赌场牌手');
const button = (page, name) => page.getByRole('button', { name, exact: true });
const results = [];

async function capture(page, result, stage) {
  const file = [result.engine, result.width, stage].join('-') + '.png';
  await page.screenshot({ path: join(out, file), animations: 'disabled', fullPage: ['one', 'six-host', 'six-guest'].includes(stage) });
  result.screenshots.push(file);
}

async function inspect(page, result, stage, selector = 'main') {
  // overflow-x:hidden can conceal buttons even when document.scrollWidth looks fine.
  // Test the real touch surface after vertical scrolling, with no horizontal panning.
  const check = await page.locator(selector).evaluate((root) => {
    const controls = [];
    for (const el of root.querySelectorAll('button, input')) {
      if (!el.getClientRects().length) continue;
      const initialLeft = el.getBoundingClientRect().left;
      el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      const { left, right, top, bottom, width, height } = el.getBoundingClientRect();
      const hit = [0.1, 0.5, 0.9].every((x) =>
        el.contains(document.elementFromPoint(left + width * x, top + height / 2)));
      controls.push({
        label: el.id || el.textContent.trim(), disabled: el.disabled,
        left, right, top, bottom, width, height, hit, scrollX, initialLeft,
      });
    }
    window.scrollTo(0, 0);
    return { width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth, controls };
  });
  result.checks[stage] = check;
  await capture(page, result, stage);
  assert.equal(check.width, result.width, stage + ' changed the mobile layout width');
  assert.ok(check.scrollWidth <= check.width + 1, stage + ' horizontal document overflow');
  assert.ok(check.controls.length > 0, stage + ' missing controls');
  for (const c of check.controls) {
    const id = stage + ' ' + c.label;
    assert.ok(c.width > 0 && c.height > 0, id + ' zero size');
    assert.ok(c.left >= -1 && c.right <= check.width + 1 && !c.scrollX && Math.abs(c.left - c.initialLeft) <= 1,
      id + ' outside horizontal bounds');
    assert.ok(c.top >= -1 && c.bottom <= check.height + 1, id + ' unreachable by vertical scrolling');
    if (!c.disabled) assert.ok(c.hit, id + ' obscured touch target');
  }
}

async function verify(browser, baseUrl, result) {
  const pages = [];
  async function phone(url, seat) {
    const page = await browser.newPage({
      viewport: { width: result.width, height: result.height }, isMobile: true, hasTouch: true,
    });
    pages.push(page);
    page.setDefaultTimeout(6000);
    const error = (message) => result.errors.push('seat ' + seat + ' ' + message);
    page.on('pageerror', (e) => error(e.message));
    page.on('console', (msg) => { if (msg.type() === 'error') error(msg.location().url + ' ' + msg.text()); });
    page.on('response', (r) => { if (r.status() >= 400) error(r.status() + ' ' + r.url()); });
    await silentPage(page);
    await page.goto(url);
    await page.locator('#ds-name').fill(names[seat - 1]);
    await expect(page.locator('#ds-name')).toHaveValue(names[seat - 1]);
    await expect(page.locator('button[type="submit"]')).toBeEnabled();
    return page;
  }

  try {
    const host = await phone(baseUrl, 1);
    await inspect(host, result, 'entry');
    await button(host, '创建好友房').tap();
    const codeField = host.getByTestId('room-code');
    await expect(codeField).toHaveText(/^[A-Z0-9]{6}$/);
    const code = await codeField.innerText();
    const invite = host.url();
    assert.equal(new URL(invite).searchParams.get('room'), code);
    const occupied = host.locator('.seat-slot.taken');
    const start = button(host, '开始开局');
    await expect(occupied).toHaveCount(1);
    await expect(start).toBeDisabled();
    await inspect(host, result, 'one');
    await host.locator('.pace-btn').filter({ hasText: '好友嘴炮' }).tap();
    await expect(host.locator('.pace-btn[aria-pressed="true"]')).toContainText('好友嘴炮');

    for (let seat = 2; seat <= 6; seat++) {
      const guest = await phone(invite, seat);
      await expect(guest.locator('#ds-code')).toHaveValue(code);
      if (seat === 2) await inspect(guest, result, 'invite');
      await button(guest, '凭码入桌').tap();
      await expect(guest.getByTestId('room-code')).toHaveText(code);
      await expect(occupied).toHaveCount(seat);
      await expect(occupied.nth(seat - 1)).toContainText(names[seat - 1]);
      if (seat === 6) await inspect(guest, result, 'six-guest');
      await button(guest, '我准备好了').tap();
      await expect(button(guest, '取消准备')).toBeVisible();
    }
    await expect(start).toBeEnabled();
    await expect(host.locator('.seat-slot .seat-name')).toContainText(names.slice(0, 6));
    await inspect(host, result, 'six-host');
    await button(host, '规则').tap();
    const drawer = host.locator('.rules-drawer');
    await expect(drawer).toBeVisible();
    await inspect(host, result, 'rules', '.rules-drawer');
    await drawer.locator('li').last().scrollIntoViewIfNeeded();
    await drawer.getByRole('button').tap();
    await expect(drawer).toBeHidden();

    const seventh = await phone(invite, 7);
    const reject = async (stage, pattern) => {
      await button(seventh, '凭码入桌').tap();
      const message = seventh.getByText(pattern).first();
      await expect(message).toBeVisible();
      result.rejections[stage] = await message.innerText();
      await expect(seventh.locator('#ds-code')).toBeEditable();
      await capture(seventh, result, stage);
    };
    await reject('full', /牌桌已满/);
    await start.tap();
    await Promise.all(pages.slice(0, 6).map((p) =>
      expect(p.locator('main[data-phase="COMMIT"]')).toBeVisible()));
    await reject('in-progress', /已开局/);
    // Six valid characters outside the room-code generator's alphabet.
    await seventh.locator('#ds-code').fill('000000');
    await reject('missing', /不存在/);
    await button(seventh, '返回主页').tap();
    await expect(button(seventh, '创建好友房')).toBeEnabled();
  } catch (e) {
    result.errors.push(e.stack || String(e));
    await Promise.allSettled(pages.map((p, i) => capture(p, result, 'failure-' + (i + 1))));
  } finally {
    await Promise.all(pages.map((p) => p.close()));
  }
}

await mkdir(out, { recursive: true });
const server = await startServer(0, '127.0.0.1');
try {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch(engine === chromium ? { channel: process.env.PW_CHANNEL || 'chrome' } : {});
    try {
      for (const [width, height] of sizes) {
        const result = { engine: engine.name(), width, height, checks: {}, rejections: {}, screenshots: [], errors: [] };
        results.push(result);
        await verify(browser, 'http://127.0.0.1:' + server.port, result);
        if (result.errors.length) {
          process.exitCode = 1;
          console.error(result.engine, width, result.errors);
        } else console.log(result.engine, width, 'lobby passed');
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
  await writeFile(join(out, 'results.json'), JSON.stringify(results, null, 2) + '\n');
}
