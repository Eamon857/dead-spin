import { silentPage } from './silent_browser.mjs';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { startServer } from '../dist-server/server/index.js';


const OUT_DIR = join(process.cwd(), process.env.DS_VERIFY_DIR || 'output/verify');
mkdirSync(OUT_DIR, { recursive: true });

async function main() {
  const srv = await startServer(0, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${srv.port}`;
  const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || 'chrome', headless: true });

  const errors = [];
  const watch = (page, tag) => {
    page.on('pageerror', (e) => errors.push(`${tag} pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`${tag} console.error: ${m.text()}`);
    });
    page.on('response', (r) => {
      if (r.status() >= 400) errors.push(`${tag} HTTP ${r.status()} ${r.url()}`);
    });
  };

  try {
    // 1. Desktop E2E flow: Entry -> Lobby -> Create Room -> Add Bots -> Tutorial -> Commit -> Decide -> Revolver -> Showdown
    const page = await browser.newPage({ viewport: { width: 1440, height: 880 } });
    await silentPage(page);
    watch(page, 'desktop');
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: '创建好友房' }).waitFor({ state: 'visible' });
    await page.screenshot({ path: join(OUT_DIR, '01-entry-desktop.png') });

    // Create normal room to inspect Lobby
    await page.getByRole('button', { name: '创建好友房' }).click();
    await page.getByTestId('room-code').waitFor({ state: 'visible' });
    await page.getByRole('button', { name: '＋ 添加 AI 补位' }).click();
    await page.getByRole('button', { name: '＋ 添加 AI 补位' }).click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(OUT_DIR, '02-lobby-desktop.png') });
    await page.getByRole('button', { name: '离开' }).click();

    // Launch 60s guided tutorial (3-player table, relaxed pace, curated Round 1 hand)
    await page.getByRole('button', { name: '60 秒上手教程' }).click();
    await page.locator('main.table-layout[data-phase="COMMIT"]').waitFor({ state: 'visible' });
    await page.waitForTimeout(450);

    // Select 2 cards (including WILD or REAL) so user sees color-coded honest/bluff claim bar
    const handCards = page.locator('.hand-row .ds-card.interactive');
    await handCards.nth(0).click();
    await handCards.nth(2).click();
    await page.waitForTimeout(250);
    assert.match(await page.locator('.claim-hint').textContent(), /合法报价 .4–.7/);
    await page.screenshot({ path: join(OUT_DIR, '03-commit-desktop.png') });

    // Submit commit and move to DECIDE
    await page.locator('.action-dock .btn-gold').click();
    await page.locator('main.table-layout[data-phase="DECIDE"]').waitFor({ state: 'visible' });
    await page.waitForTimeout(450);

    // Target first opponent and slap a sticker on them!
    await page.locator('.opponents-row .opp-card').first().click();
    await page.getByRole('button', { name: '这货在演' }).click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(OUT_DIR, '04-decide-desktop.png') });

    // Accuse opponent to trigger UV Showdown + 2.5D Revolver Execution Modal!
    await page.locator('.action-dock .btn-crimson').click();
    await page.locator('main.table-layout[data-phase="SHOWDOWN"]').waitFor({ state: 'visible' });
    await page.locator('.revolver-overlay[data-result]:not([data-result=""])').waitFor({ timeout: 4000 });
    await page.screenshot({ path: join(OUT_DIR, '05-revolver-desktop.png') });
    await page.getByRole('button', { name: '跳过动画' }).click();
    await page.locator('.round-details[open]').waitFor();
    await page.waitForTimeout(650);
    assert.equal(await page.locator('.showdown-card.lie').count(), 1);
    assert.equal(await page.locator('.showdown-card.truth').count(), 1);
    assert.match(await page.locator('.showdown-card.lie').innerText(), /真牌虚报/);
    assert.match(await page.locator('.showdown-card.truth').innerText(), /钓鱼反杀/);
    await page.screenshot({ path: join(OUT_DIR, '06-showdown-desktop.png') });

    // Verify no horizontal overflow on desktop
    const desktopOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    if (desktopOverflow) errors.push('Desktop horizontal overflow detected');
    await page.close();

    // 2. Mobile Portrait E2E (390x844 iPhone)
    const mobile = await browser.newPage({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    await silentPage(mobile);
    watch(mobile, 'mobile');
    await mobile.goto(baseUrl, { waitUntil: 'networkidle' });
    await mobile.getByRole('button', { name: '单人秒开 (vs 3 AI)' }).click();
    await mobile.locator('main.table-layout[data-phase="COMMIT"]').waitFor({ state: 'visible' });
    await mobile.waitForTimeout(450);
    await mobile.locator('.hand-row .ds-card.interactive').first().click();
    await mobile.waitForTimeout(250);
    await mobile.screenshot({ path: join(OUT_DIR, '07-mobile-commit.png') });

    const mobileOverflow1 = await mobile.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    if (mobileOverflow1) errors.push('Mobile COMMIT horizontal overflow detected');

    await mobile.locator('.action-dock .btn-gold').click();
    await mobile.locator('main.table-layout[data-phase="DECIDE"]').waitFor({ state: 'visible' });
    await mobile.waitForTimeout(450);
    await mobile.locator('.opponents-row .opp-card').first().click();
    await mobile.waitForTimeout(250);
    await mobile.screenshot({ path: join(OUT_DIR, '08-mobile-decide.png') });

    const mobileOverflow2 = await mobile.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    if (mobileOverflow2) errors.push('Mobile DECIDE horizontal overflow detected');
    await mobile.close();

    console.log('E2E Errors:', errors.length);
    if (errors.length > 0) {
      console.error(errors.join('\n'));
      process.exitCode = 1;
    } else {
      console.log('ALL DESKTOP + MOBILE E2E CHECKS PASSED WITH 0 ERRORS! Screenshots ->', OUT_DIR);
    }
  } finally {
    await browser.close();
    await srv.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
