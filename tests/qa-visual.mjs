// STORMFALL — visual / layout QA (screenshots + overlap + clipping checks).
// Read-only: never edits the game. Screenshots go to /tmp/pw/shots-qa/.
// Usage: node tests/qa-visual.mjs [desktop|touch|portrait]
import { createRequire } from 'node:module';
import fs from 'node:fs';

const require = createRequire('/tmp/pw/');
const { chromium } = require('playwright');

const BASE = 'http://127.0.0.1:3000/';
const OUT = '/tmp/pw/shots-qa';
fs.mkdirSync(OUT, { recursive: true });
const mode = process.argv[2] ?? 'desktop';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const MENU_SEL = [
  '.menu-panel', '.menu-brand', '.menu-tagline', '#btn-play', '.hero-picker', '.menu-actions',
  '.menu-footer', '.menu-features', '.menu-credit',
];
const HUD_SEL = [
  '#hud-top-left .counters', '.minimap-wrap', '#compass', '#storm-pill', '#killfeed', '#match-banner',
  '#elim-banner', '#drop-hint', '#altimeter', '#interact-prompt', '#use-progress', '#toasts',
  '#vitals', '#materials', '#hotbar', '#capture-hint', '#crosshair', '#hitmarker',
];
const TOUCH_SEL = ['#touch-joy', '#touch-ui .t-btn'];
const MAP_SEL = ['.map-frame', '.map-legend'];
const PAUSE_SEL = [
  '.pause-card', '.pause-card .modal-eyebrow', '.pause-card h2', '.pause-btns', '.pause-card .help-settings',
  '.pause-controls', '#btn-resume', '#btn-restart', '#btn-quit',
];
const END_SEL = [
  '.end-card', '#end-eyebrow', '#end-title', '#end-subtitle', '.end-main', '#end-placement', '#end-stats',
  '.end-actions', '#btn-again', '#btn-menu',
];
const HELP_SEL = ['.help-card', '.help-card h2', '.help-grid', '.help-settings', '#btn-help-close'];

const logs = [];
function attachLogs(page) {
  page.on('console', (m) => { if (m.type() === 'error') logs.push('[err] ' + m.text().slice(0, 300)); });
  page.on('pageerror', (e) => logs.push('[pageerror] ' + String(e).slice(0, 400)));
  page.on('crash', () => logs.push('[crash] ' + page.url()));
}

const ev = (page, fn, arg) => page.evaluate(fn, arg);
const step = (page, n) => ev(page, (n) => { const g = window.__stormfall.game; for (let i = 0; i < n; i++) g.update(0.05); }, n);

async function audit(page, tag, selectors) {
  const res = await ev(page, ({ selectors }) => {
    const vw = window.innerWidth, vh = window.innerHeight;
    const items = [];
    for (const sel of selectors) {
      document.querySelectorAll(sel).forEach((el, idx) => {
        if (el.closest('.hidden')) return;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) return;
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) return;
        items.push({ name: sel + (idx ? `#${idx}` : ''), sel, idx, r: { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height } });
      });
    }
    const round = (v) => Math.round(v * 10) / 10;
    const overlaps = [];
    for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
      const a = items[i], b = items[j];
      if (a.name === b.name) continue;
      const oa = document.querySelectorAll(a.sel)[a.idx], ob = document.querySelectorAll(b.sel)[b.idx];
      if (oa && ob && (oa.contains(ob) || ob.contains(oa))) continue;
      const ox = Math.min(a.r.r, b.r.r) - Math.max(a.r.l, b.r.l);
      const oy = Math.min(a.r.b, b.r.b) - Math.max(a.r.t, b.r.t);
      if (ox > 2 && oy > 2) overlaps.push({ a: a.name, b: b.name, ox: round(ox), oy: round(oy), aRect: [round(a.r.l), round(a.r.t), round(a.r.w), round(a.r.h)], bRect: [round(b.r.l), round(b.r.t), round(b.r.w), round(b.r.h)] });
    }
    const clipped = items.filter((it) => it.r.l < -2 || it.r.t < -2 || it.r.r > vw + 2 || it.r.b > vh + 2)
      .map((it) => ({ name: it.name, rect: [round(it.r.l), round(it.r.t), round(it.r.r), round(it.r.b)] }));
    const rects = {};
    for (const it of items) rects[it.name] = [round(it.r.l), round(it.r.t), round(it.r.r), round(it.r.b)];
    return { vw, vh, overlaps, clipped, rects };
  }, { selectors });
  const ov = res.overlaps.map((o) => `${o.a} x ${o.b} (${o.ox}x${o.oy}px)`).join('; ');
  const cl = res.clipped.map((c) => `${c.name} [${c.rect.join(',')}]`).join('; ');
  console.log(`AUDIT ${tag} [${res.vw}x${res.vh}] overlaps=${res.overlaps.length ? ov : 'none'} clipped=${res.clipped.length ? cl : 'none'}`);
  return res;
}

async function textAudit(page, tag, selectors) {
  const res = await ev(page, (selectors) => {
    const out = [];
    for (const sel of selectors) document.querySelectorAll(sel).forEach((el) => {
      if (el.closest('.hidden')) return;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') return;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return;
      const clipX = el.scrollWidth > el.clientWidth + 2;
      const clipY = el.scrollHeight > el.clientHeight + 2;
      if (clipX || clipY) out.push(`${sel} "${(el.innerText || '').replace(/\s+/g, ' ').slice(0, 28)}" sw${el.scrollWidth}/cw${el.clientWidth} sh${el.scrollHeight}/ch${el.clientHeight}`);
    });
    return [...new Set(out)];
  }, selectors);
  console.log(`TEXT ${tag}: ${res.length ? res.join('; ') : 'no overflow'}`);
  return res;
}

async function snap(page, name, tag, selectors, textSel) {
  await sleep(650);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  let res = null;
  if (tag && selectors) res = await audit(page, tag, selectors);
  if (tag && textSel) await textAudit(page, tag, textSel);
  return res;
}

const hotbarText = ['#hotbar .slot-name', '#hotbar .slot-sub', '#hotbar .slot-key', '#hotbar .slot-ammo', '#hotbar .slot-rarity', '.t-btn', '#storm-pill', '#vitals', '.menu-actions .btn', '#btn-play', '.end-actions .btn', '.pause-btns .btn'];

async function setupGear(page) {
  await ev(page, () => {
    const g = window.__stormfall.game;
    g.player.yaw = 0.7; g.player.pitch = -0.05; g.player.hp = 100;
    g.weapons[0] = { defId: 'ar', rarity: 'legendary', mag: 30 };
    g.weapons[1] = { defId: 'smg', rarity: 'epic', mag: 30 };
    g.weapons[2] = { defId: 'shotgun', rarity: 'rare', mag: 5 };
    g.ammo = { light: 120, medium: 120, shells: 20, heavy: 12 };
    g.activeSlot = 0; g.gunKey = ''; g.refreshGunModel();
    g.damagePlayer = function () {}; // keep the test player alive during screenshots
  });
}

async function killAll(page) {
  return ev(page, () => {
    const g = window.__stormfall.game;
    for (const b of g.bots.bots.filter((x) => x.alive)) g.bots.damageBot(b, 9999, 'player', { head: false, weaponName: 'Sentinel AR' });
    return { alive: g.bots.aliveCount(), state: g.state };
  });
}

async function loadMenu(page, url = BASE) {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__stormfall && window.__stormfall.mode === 'menu', null, { timeout: 120000 });
  await sleep(900);
}

// ============================================================================================
async function runDesktop(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  attachLogs(page);
  await loadMenu(page);
  await snap(page, 'd-menu-1440', 'menu-1440', MENU_SEL, ['.menu-brand .logo', '#btn-play', '.menu-actions .btn']);
  await page.setViewportSize({ width: 1280, height: 720 });
  await snap(page, 'd-menu-1280', 'menu-1280', MENU_SEL, ['.menu-brand .logo', '#btn-play', '.menu-actions .btn']);
  await page.setViewportSize({ width: 1024, height: 640 });
  await snap(page, 'd-menu-1024', 'menu-1024', MENU_SEL, ['.menu-brand .logo', '#btn-play', '.menu-actions .btn']);
  // help modal at 1024
  await page.click('#btn-help');
  await snap(page, 'd-help-1024', 'help-1024', HELP_SEL, ['.help-card h2', '.help-item b']);
  await page.click('#btn-help-close');
  await sleep(300);

  await page.setViewportSize({ width: 1280, height: 720 });
  await sleep(500);
  await page.click('#btn-play');
  await page.waitForFunction(() => window.__stormfall.mode === 'game' && window.__stormfall.game, null, { timeout: 30000 });
  await step(page, 8);
  await snap(page, 'd-bus-1280', 'bus-1280', HUD_SEL, hotbarText);

  await page.keyboard.press('Space'); await sleep(100);
  await step(page, 14);
  await snap(page, 'd-skydive-1280', 'skydive-1280', HUD_SEL, ['#drop-hint']);
  await page.keyboard.press('Space'); await sleep(100);
  await step(page, 12);
  await snap(page, 'd-glide-1280', 'glide-1280', HUD_SEL, ['#drop-hint']);

  const landed = await ev(page, () => { const g = window.__stormfall.game; let n = 0; while (g.state !== 'playing' && n < 800) { g.update(0.05); n++; } return { state: g.state, secs: +(n * 0.05).toFixed(1) }; });
  console.log('LANDED', JSON.stringify(landed));
  await step(page, 3);
  await snap(page, 'd-landed-1280', 'landed-1280', HUD_SEL, hotbarText);

  await setupGear(page);
  await step(page, 8);
  await snap(page, 'd-playing-1280', 'playing-1280', HUD_SEL, hotbarText);

  await page.setViewportSize({ width: 1024, height: 640 });
  await sleep(500); await step(page, 1);
  await snap(page, 'd-playing-1024', 'playing-1024', HUD_SEL, hotbarText);
  await page.setViewportSize({ width: 1280, height: 720 });
  await sleep(500); await step(page, 1);

  // ADS + scope
  await page.mouse.move(640, 360);
  await page.mouse.down({ button: 'right' }); await step(page, 4);
  await snap(page, 'd-ads-1280', 'ads-1280', HUD_SEL, hotbarText);
  await page.mouse.up({ button: 'right' }); await step(page, 2);
  await page.keyboard.press('Digit3'); await step(page, 2);
  await page.mouse.down({ button: 'right' }); await step(page, 4);
  await snap(page, 'd-scope-1280', 'scope-1280', ['#scope-overlay', '#storm-pill', '#vitals', '#hotbar']);
  await page.mouse.up({ button: 'right' }); await step(page, 2);
  await page.keyboard.press('Digit1'); await step(page, 2);

  // Build mode
  await page.keyboard.press('KeyQ'); await step(page, 2);
  await ev(page, () => { const g = window.__stormfall.game; g.player.yaw = 0; g.player.pitch = -0.14; });
  await step(page, 1);
  await snap(page, 'd-build-ghost-1280', 'build-ghost-1280', HUD_SEL, hotbarText);

  const oneClick = async () => { await page.mouse.move(640, 360); await page.mouse.down(); await sleep(120); await step(page, 1); await page.mouse.up(); await step(page, 1); };
  await oneClick();
  await ev(page, () => { window.__stormfall.game.player.yaw = Math.PI / 2; });
  await page.keyboard.press('Digit3'); await page.keyboard.press('KeyT'); await step(page, 2); await oneClick();
  await ev(page, () => { window.__stormfall.game.player.yaw = Math.PI; });
  await page.keyboard.press('Digit2'); await step(page, 2); await oneClick();
  await ev(page, () => { window.__stormfall.game.player.yaw = -Math.PI / 2; });
  await page.keyboard.press('Digit4'); await page.keyboard.press('KeyT'); await step(page, 2); await oneClick();
  console.log('BUILD', JSON.stringify(await ev(page, () => { const g = window.__stormfall.game; return { pieces: g.builder.pieces.size, list: [...g.builder.pieces.values()].map((p) => `${p.type}:${p.material}`), mats: { ...g.mats } }; })));
  await ev(page, () => { const g = window.__stormfall.game; g.player.yaw = Math.PI * 0.75; g.player.pitch = -0.06; });
  await step(page, 3);
  await snap(page, 'd-build-placed-1280', 'build-placed-1280', HUD_SEL, hotbarText);
  await page.keyboard.press('KeyQ'); await step(page, 2);

  // Map
  await page.keyboard.press('KeyM'); await step(page, 2); await sleep(250);
  await snap(page, 'd-map-1280', 'map-1280', MAP_SEL);
  await page.setViewportSize({ width: 1024, height: 640 }); await sleep(500);
  await snap(page, 'd-map-1024', 'map-1024', MAP_SEL);
  await page.setViewportSize({ width: 1280, height: 720 }); await sleep(400);
  await page.keyboard.press('KeyM'); await step(page, 2);

  // Pause
  await ev(page, () => window.__stormfall.game.setPaused(true)); await sleep(450);
  await snap(page, 'd-pause-1280', 'pause-1280', PAUSE_SEL, ['.pause-btns .btn', '.pause-controls span']);
  await page.setViewportSize({ width: 1024, height: 640 }); await sleep(500);
  await snap(page, 'd-pause-1024', 'pause-1024', PAUSE_SEL, ['.pause-controls span']);
  await page.setViewportSize({ width: 1280, height: 720 }); await sleep(400);
  await page.click('#btn-resume'); await sleep(450); await step(page, 2);

  // Victory
  console.log('KILL_ALL', JSON.stringify(await killAll(page)));
  await step(page, 55); await sleep(300);
  await snap(page, 'd-victory-1280', 'victory-1280', END_SEL, ['.end-actions .btn', '#end-title', '.end-stat']);
  // Defeat (new match)
  await page.click('#btn-again');
  await page.waitForFunction(() => { const s = window.__stormfall; return s.mode === 'game' && s.game && s.game.state === 'bus'; }, null, { timeout: 30000 });
  await step(page, 2);
  await ev(page, () => {
    const g = window.__stormfall.game;
    g.dropFromBus();
    const lp = g.bots.findLanding(0, -35, 20, null);
    g.player.pos.set(lp.x, lp.y + 1, lp.z);
    g.landAt(g.world.supportHeight(lp.x, lp.z, lp.y + 3));
    g.damagePlayer(500, { name: 'NovaKite', x: lp.x + 3, z: lp.z }, { weaponName: 'Sentinel AR' });
  });
  await step(page, 35); await sleep(300);
  await snap(page, 'd-defeat-1280', 'defeat-1280', END_SEL, ['.end-actions .btn', '#end-title', '.end-stat']);

  await ctx.close();
}

// ============================================================================================
async function runTouch(browser, { width, height, dpr, prefix }) {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: dpr });
  const page = await ctx.newPage();
  attachLogs(page);
  await loadMenu(page, BASE + '?touch=1');
  console.log(`TOUCH_INIT ${prefix}`, JSON.stringify(await ev(page, () => ({ touchEnabled: window.__stormfall.touch?.enabled, touchUi: !!document.getElementById('touch-ui'), touchMode: document.documentElement.classList.contains('touch-mode') }))));
  await snap(page, `${prefix}-menu`, `${prefix}-menu`, MENU_SEL, ['.menu-actions .btn', '#btn-play']);
  await page.tap('#btn-play');
  await page.waitForFunction(() => window.__stormfall.mode === 'game' && window.__stormfall.game, null, { timeout: 30000 });
  await step(page, 8);
  const touchSel = [...HUD_SEL, ...TOUCH_SEL];
  await snap(page, `${prefix}-bus`, `${prefix}-bus`, touchSel, hotbarText);

  await page.tap('[data-act="jump"]'); await sleep(150);
  await step(page, 14);
  await snap(page, `${prefix}-skydive`, `${prefix}-skydive`, touchSel, [...hotbarText, '#drop-hint']);
  await page.tap('[data-act="jump"]'); await sleep(150);
  await step(page, 10);
  await snap(page, `${prefix}-glide`, `${prefix}-glide`, touchSel, ['#drop-hint']);

  const landed = await ev(page, () => { const g = window.__stormfall.game; let n = 0; while (g.state !== 'playing' && n < 800) { g.update(0.05); n++; } return { state: g.state, secs: +(n * 0.05).toFixed(1) }; });
  console.log(`LANDED ${prefix}`, JSON.stringify(landed));
  await step(page, 3);
  await snap(page, `${prefix}-landed`, `${prefix}-landed`, touchSel, hotbarText);

  await setupGear(page);
  await step(page, 8);
  const res = await snap(page, `${prefix}-playing`, `${prefix}-playing`, touchSel, hotbarText);
  // touch button sizes + layout summary
  console.log(`TOUCH_BTNS ${prefix}`, JSON.stringify(await ev(page, () => [...document.querySelectorAll('#touch-ui .t-btn')].map((b) => { const r = b.getBoundingClientRect(); const cs = getComputedStyle(b); return { act: b.dataset.act, text: b.textContent, w: Math.round(r.width), h: Math.round(r.height), l: Math.round(r.left), t: Math.round(r.top), vis: cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity) > 0.05 }; }))));

  // Build mode
  await page.tap('[data-act="build"]'); await step(page, 2); await sleep(200);
  await snap(page, `${prefix}-build`, `${prefix}-build`, touchSel, hotbarText);
  await page.tap('[data-act="build"]'); await step(page, 2);

  // Map (touch layer should hide)
  await page.tap('[data-act="map"]'); await step(page, 2); await sleep(250);
  console.log(`MAP_OPEN ${prefix}`, JSON.stringify(await ev(page, () => ({ mapOpen: window.__stormfall.game.mapOpen, hidden: document.getElementById('map-overlay').classList.contains('hidden'), touchHidden: document.getElementById('touch-ui').classList.contains('hidden') }))));
  await snap(page, `${prefix}-map`, `${prefix}-map`, MAP_SEL);
  await page.touchscreen.tap(Math.round(width / 2), Math.round(height * 0.8)); await step(page, 2); await sleep(250);
  console.log(`MAP_TAP_CLOSE ${prefix}`, JSON.stringify(await ev(page, () => ({ mapOpen: window.__stormfall.game.mapOpen, hidden: document.getElementById('map-overlay').classList.contains('hidden') }))));
  if (await ev(page, () => window.__stormfall.game.mapOpen)) { await page.tap('[data-act="map"]').catch(() => {}); await step(page, 2); }

  // Pause
  await page.tap('[data-act="pause"]'); await sleep(450);
  console.log(`PAUSE_OPEN ${prefix}`, JSON.stringify(await ev(page, () => ({ paused: window.__stormfall.game.paused, hidden: document.getElementById('pause-screen').classList.contains('hidden'), touchHidden: document.getElementById('touch-ui').classList.contains('hidden') }))));
  await snap(page, `${prefix}-pause`, `${prefix}-pause`, PAUSE_SEL, ['.pause-btns .btn']);
  await page.tap('#btn-resume'); await sleep(450); await step(page, 2);

  // End screen
  console.log(`KILL_ALL ${prefix}`, JSON.stringify(await killAll(page)));
  await step(page, 55); await sleep(300);
  await snap(page, `${prefix}-end`, `${prefix}-end`, END_SEL, ['.end-actions .btn', '#end-title', '.end-stat']);
  await ctx.close();
  return res;
}

// ============================================================================================
async function runTouchPlayingPortrait(browser) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  attachLogs(page);
  await loadMenu(page, BASE + '?touch=1');
  await snap(page, 'p-menu', 'p-menu', MENU_SEL, ['.menu-actions .btn', '#btn-play']);
  await page.tap('#btn-play');
  await page.waitForFunction(() => window.__stormfall.mode === 'game' && window.__stormfall.game, null, { timeout: 30000 });
  await step(page, 8);
  const touchSel = [...HUD_SEL, ...TOUCH_SEL];
  await snap(page, 'p-bus', 'p-bus', touchSel, hotbarText);
  await ev(page, () => {
    const g = window.__stormfall.game;
    g.dropFromBus();
    const lp = g.bots.findLanding(0, -35, 24, null);
    g.player.pos.set(lp.x, lp.y + 2, lp.z);
    g.landAt(g.world.supportHeight(lp.x, lp.z, lp.y + 3));
  });
  await setupGear(page);
  await step(page, 10);
  await snap(page, 'p-playing', 'p-playing', touchSel, hotbarText);
  await page.tap('[data-act="build"]'); await step(page, 2); await sleep(200);
  await snap(page, 'p-build', 'p-build', touchSel, hotbarText);
  await page.tap('[data-act="build"]'); await step(page, 2);
  await page.tap('[data-act="pause"]'); await sleep(450);
  await snap(page, 'p-pause', 'p-pause', PAUSE_SEL, ['.pause-btns .btn']);
  await page.tap('#btn-resume'); await sleep(400); await step(page, 1);
  await page.tap('[data-act="map"]'); await step(page, 2); await sleep(250);
  await snap(page, 'p-map', 'p-map', MAP_SEL);
  await ctx.close();
}

// ============================================================================================
async function runExtras(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  attachLogs(page);
  await loadMenu(page);
  await page.click('#btn-play');
  await page.waitForFunction(() => window.__stormfall.mode === 'game' && window.__stormfall.game, null, { timeout: 30000 });
  await ev(page, () => {
    const g = window.__stormfall.game;
    g.dropFromBus();
    g.damagePlayer = function () {};
    const chests = g.loot.chests.filter((c) => !c.opened);
    let ok = false;
    for (const c of chests) {
      const d = Math.hypot(c.x, c.z) || 1;
      const px = c.x - (c.x / d) * 1.5, pz = c.z - (c.z / d) * 1.5;
      g.landAt(g.world.supportHeight(px, pz, c.y + 4));
      g.player.pos.set(px, g.world.supportHeight(px, pz, c.y + 4), pz);
      g.player.yaw = Math.atan2(c.x - px, c.z - pz); g.player.pitch = -0.28;
      for (let i = 0; i < 2; i++) g.update(0.05);
      const pr = document.getElementById('interact-prompt');
      if (!pr.classList.contains('hidden')) { ok = true; window.__qaChest = c; break; }
    }
    window.__qaChestOk = ok;
  });
  await step(page, 4);
  console.log('CHEST_PROMPT', JSON.stringify(await ev(page, () => ({ ok: window.__qaChestOk, prompt: document.getElementById('interact-prompt').innerText.replace(/\s+/g, ' '), hidden: document.getElementById('interact-prompt').classList.contains('hidden'), state: window.__stormfall.game.state }))));
  await snap(page, 'x-chest-prompt-1280', 'chest-prompt-1280', HUD_SEL, hotbarText);
  await page.keyboard.press('KeyE'); await sleep(120); await step(page, 8);
  console.log('CHEST_OPEN', JSON.stringify(await ev(page, () => ({ chests: window.__stormfall.game.stats.chests, opened: !!window.__qaChest.opened }))));
  await snap(page, 'x-chest-open-1280', 'chest-open-1280', HUD_SEL, hotbarText);

  // 1024x640: reload progress bar + prompt + toast stack
  await page.setViewportSize({ width: 1024, height: 640 }); await sleep(500);
  await ev(page, () => {
    const g = window.__stormfall.game;
    g.weapons[0] = { defId: 'ar', rarity: 'rare', mag: 12 };
    g.ammo = { light: 120, medium: 90, shells: 20, heavy: 12 };
    g.activeSlot = 0; g.gunKey = ''; g.refreshGunModel();
    g.hud.toast('Storm eye shrinks in 15 seconds', 'storm');
  });
  await step(page, 2);
  await page.keyboard.press('KeyR'); await sleep(100); await step(page, 3);
  await snap(page, 'x-reload-1024', 'reload-1024', HUD_SEL, hotbarText);
  await step(page, 58);

  // sniper scope at 1280x720
  await page.setViewportSize({ width: 1280, height: 720 }); await sleep(500);
  await ev(page, () => {
    const g = window.__stormfall.game;
    g.weapons[2] = { defId: 'sniper', rarity: 'legendary', mag: 1 };
    g.activeSlot = 2; g.gunKey = ''; g.refreshGunModel();
    g.player.pitch = -0.04;
  });
  await step(page, 2);
  await page.mouse.move(640, 360);
  await page.mouse.down({ button: 'right' }); await step(page, 6);
  console.log('SCOPE', JSON.stringify(await ev(page, () => { const g = window.__stormfall.game; return { scoped: g.isScoped(), fov: +g.camera.fov.toFixed(1), overlay: document.getElementById('scope-overlay').className, rigVisible: g.rig.root.visible }; })));
  await snap(page, 'x-scope-1280', 'scope-1280', ['#scope-overlay', '#storm-pill', '#vitals', '#hotbar', '#compass']);
  await page.mouse.up({ button: 'right' }); await step(page, 2);
  await ctx.close();
}

// ============================================================================================
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
try {
  if (mode === 'desktop') await runDesktop(browser);
  else if (mode === 'touch') await runTouch(browser, { width: 800, height: 360, dpr: 2, prefix: 't' });
  else if (mode === 'portrait') await runTouchPlayingPortrait(browser);
  else if (mode === 'extras') await runExtras(browser);
  else { await runDesktop(browser); await runTouch(browser, { width: 800, height: 360, dpr: 2, prefix: 't' }); await runTouchPlayingPortrait(browser); await runExtras(browser); }
} catch (e) {
  console.log('FATAL', String(e && e.stack || e).slice(0, 900));
  process.exitCode = 1;
} finally {
  console.log('ERRORS', JSON.stringify([...new Set(logs)].slice(0, 15), null, 1));
  await browser.close();
}
