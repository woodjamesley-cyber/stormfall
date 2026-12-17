// QA gameplay test for STORMFALL — run with:
//   export LD_LIBRARY_PATH=/tmp/pw/sysroot/usr/lib/x86_64-linux-gnu:/tmp/pw/sysroot/usr/lib64:/tmp/pw/sysroot/lib/x86_64-linux-gnu FONTCONFIG_FILE=/tmp/pw/fonts.conf XDG_CACHE_HOME=/tmp/pw/xdgcache PLAYWRIGHT_BROWSERS_PATH=/workspace/homes/e737ca3e5cc63e5236a331ad/.cache/ms-playwright
//   node tests/qa-gameplay.mjs
// Requires the dev server at http://127.0.0.1:3000/ and Playwright in /tmp/pw.
import { createRequire } from 'node:module';
const requirePw = createRequire('/tmp/pw/package.json');
let chromium;
try { ({ chromium } = requirePw('playwright')); } catch (e) { ({ chromium } = await import('playwright')); }

const URL = 'http://127.0.0.1:3000/';
const results = [];
let passed = 0, failed = 0;
function check(name, ok, detail = '') {
  const d = typeof detail === 'string' ? detail : JSON.stringify(detail);
  if (ok) { passed++; results.push({ name, ok: true, detail: d }); console.log(`PASS ${name} ${d}`); }
  else { failed++; results.push({ name, ok: false, detail: d }); console.log(`FAIL ${name} ${d}`); }
  return ok;
}
const section = (t) => console.log(`\n=== ${t} ===`);

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const context = await browser.newContext({ viewport: { width: 1024, height: 640 } });
const page = await context.newPage();
const consoleErrors = [], consoleWarnings = [], pageErrors = [];
page.on('console', (m) => {
  const t = m.text();
  if (m.type() === 'error') consoleErrors.push(t.slice(0, 300));
  else if (m.type() === 'warning' && !/ReadPixels|GL Driver Message|GPU stall/i.test(t)) consoleWarnings.push(t.slice(0, 300));
});
page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 500)));
page.setDefaultTimeout(30000);
const ev = (fn, arg) => page.evaluate(fn, arg);
const sleep = (ms) => page.waitForTimeout(ms);
const keyPress = async (k) => { await page.keyboard.press(k); await sleep(40); };
const keyDown = async (k) => { await page.keyboard.down(k); await sleep(40); };
const keyUp = async (k) => { await page.keyboard.up(k); await sleep(40); };
const mouseDown = async (button = 'left') => { await page.mouse.move(512, 320); await page.mouse.down({ button }); await sleep(30); };
const mouseUp = async (button = 'left') => { await page.mouse.up({ button }); await sleep(30); };
const step = (n) => ev((n) => { const g = window.__stormfall.game; for (let i = 0; i < n; i++) g.update(0.05); return g.state; }, n);
const ginfo = (fnStr) => ev(new Function('g', `return (${fnStr})(g);`));

async function installHelpers() {
  await ev(() => {
    const POND = { x: -70, z: -100, r: 27 };
    window.__qa = {
      g() { return window.__stormfall.game; },
      step(n, dt = 0.05) { const g = this.g(); for (let i = 0; i < n; i++) g.update(dt); return g.state; },
      findFlat(x0 = -10, z0 = 20, r = 110, avoid = null) {
        const g = this.g(), w = g.world;
        let best = null, bestScore = 1e9;
        for (let ix = -r; ix <= r; ix += 6) {
          for (let iz = -r; iz <= r; iz += 6) {
            const x = Math.round(x0 + ix + 3), z = Math.round(z0 + iz + 3);
            if (Math.hypot(x, z) > 166) continue;
            if (avoid && Math.hypot(x - avoid.x, z - avoid.z) < avoid.r) continue;
            if (Math.hypot(x - POND.x, z - POND.z) < POND.r) continue;
            const h = w.heightAt(x, z);
            if (h < 1.8 || h > 24) continue;
            const hs = [
              w.heightAt(x + 3, z), w.heightAt(x - 3, z), w.heightAt(x, z + 3), w.heightAt(x, z - 3),
              w.heightAt(x + 5, z), w.heightAt(x, z + 5), w.heightAt(x, z - 5), w.heightAt(x + 8, z), w.heightAt(x, z + 8),
            ];
            if (hs.some((v) => v < 1.2 || Math.abs(v - h) > 1.1)) continue;
            let blocked = false;
            for (const [ox, oz] of [[0, 0], [0, 2.2], [0, 4.2], [0, 6.2], [0, 8.0], [-2.4, 3], [2.4, 3], [-3, 0], [3, 0], [-2.4, 6], [2.4, 6]]) {
              const probe = { x: x + ox, y: h, z: z + oz };
              w.resolveMovement(probe, 0.5, 1.8, h, 0.45);
              if (Math.hypot(probe.x - (x + ox), probe.z - (z + oz)) > 0.08) { blocked = true; break; }
            }
            if (blocked) continue;
            for (const hv of w.harvestables) if (hv.active && Math.hypot(hv.x - x, hv.z - z) < 7.5) { blocked = true; break; }
            if (blocked) continue;
            let flat = 0; for (const v of hs) flat += Math.abs(v - h);
            if (flat < bestScore) { bestScore = flat; best = { x, z, y: h }; }
            if (flat < 0.3) return { x, z, y: h };
          }
        }
        return best;
      },
      findFlatAvoid(spots, x0, z0, r) {
        for (let k = 0; k < 40; k++) {
          const p = this.findFlat(x0 + (Math.random() - 0.5) * 60, z0 + (Math.random() - 0.5) * 60, r);
          if (!p) continue;
          if (spots.every((s) => Math.hypot(s.x - p.x, s.z - p.z) > 14)) return p;
        }
        return null;
      },
      teleport(x, z, yaw = 0, pitch = 0, yOverride = null) {
        const g = this.g(), p = g.player;
        const y = yOverride !== null ? yOverride : g.world.supportHeight(x, z, 200);
        p.pos.set(x, y, z); p.vel.set(0, 0, 0); p.grounded = true; p.yaw = yaw; p.pitch = pitch; p.speedXZ = 0;
        g.updateCamera(0.016);
        return y;
      },
      aim(x, y, z) {
        const g = this.g(), p = g.player;
        for (let k = 0; k < 8; k++) {
          const c = g.camera.position; const dx = x - c.x, dy = y - c.y, dz = z - c.z;
          p.yaw = Math.atan2(dx, dz); p.pitch = Math.atan2(dy, Math.hypot(dx, dz));
          g.updateCamera(0.016);
        }
        return { yaw: +p.yaw.toFixed(3), pitch: +p.pitch.toFixed(3) };
      },
    };
  });
}

let matchNo = 0;
async function waitMenu() {
  await page.waitForFunction(() => window.__stormfall && window.__stormfall.mode === 'menu', null, { timeout: 90000 });
}
async function startViaButton() {
  await page.click('#btn-play');
  await page.waitForFunction(() => window.__stormfall.mode === 'game' && window.__stormfall.game, null, { timeout: 30000 });
  matchNo++;
}
async function dropAndLandReal() {
  await page.keyboard.press('Space'); await sleep(60);
  return ev(() => { const g = window.__stormfall.game; let n = 0; while (g.state !== 'playing' && g.state !== 'ended' && n < 900) { g.update(0.05); n++; } return { state: g.state, secs: +(n * 0.05).toFixed(1) }; });
}
async function dropAndLandProtected() {
  return ev(() => {
    const g = window.__stormfall.game; const p = g.player;
    const orig = g.damagePlayer; g.damagePlayer = () => {};
    g.dropFromBus();
    let n = 0; while (g.state !== 'playing' && g.state !== 'ended' && n < 900) { g.update(0.05); n++; }
    delete g.damagePlayer;
    return { state: g.state, secs: +(n * 0.05).toFixed(1), pos: p.pos.toArray().map((v) => +v.toFixed(1)) };
  });
}

try {
  section('1. LOAD / MENU / START');
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await waitMenu();
  const menuInfo = await ev(() => {
    const ms = document.getElementById('menu-screen'), btn = document.getElementById('btn-play');
    return { mode: window.__stormfall.mode, menuHidden: ms.classList.contains('hidden'), btnVisible: !!btn && btn.offsetWidth > 0, btnText: btn ? btn.innerText.replace(/\s+/g, ' ').trim() : '' };
  });
  check('menu_visible', menuInfo.mode === 'menu' && !menuInfo.menuHidden && menuInfo.btnVisible && /DROP IN/i.test(menuInfo.btnText), menuInfo);
  await installHelpers();
  await startViaButton();
  const bus = await ev(() => {
    const g = window.__stormfall.game;
    return {
      state: g.state, bots: g.bots.bots.length, aliveBots: g.bots.aliveCount(), waitBots: g.bots.bots.filter((b) => b.state === 'wait').length,
      hudHidden: document.getElementById('hud').classList.contains('hidden'), aliveTxt: document.getElementById('hud-alive').innerText.replace(/\s+/g, ' ').trim(), busT: +g.busT.toFixed(3),
    };
  });
  check('click_play_starts_bus', bus.state === 'bus' && bus.bots === 23 && bus.aliveBots === 23 && /24/.test(bus.aliveTxt) && !bus.hudHidden, bus);
  check('bots_wait_in_bus', bus.waitBots === 23, { wait: bus.waitBots });

  section('2. DROP / SKYDIVE / GLIDE / LAND');
  await step(6);
  await keyPress('Space');
  const st1 = await ev(() => { const g = window.__stormfall.game; return { state: g.state, agl: +(g.player.pos.y - g.world.heightAt(g.player.pos.x, g.player.pos.z)).toFixed(1) }; });
  check('space_drops_from_bus', st1.state === 'skydive', st1);
  const st2 = await ev(() => { const g = window.__stormfall.game; const a0 = g.player.pos.y - g.world.heightAt(g.player.pos.x, g.player.pos.z); for (let i = 0; i < 12; i++) g.update(0.05); return { state: g.state, agl0: +a0.toFixed(1), agl1: +(g.player.pos.y - g.world.heightAt(g.player.pos.x, g.player.pos.z)).toFixed(1) }; });
  check('skydive_descends', st2.state === 'skydive' && st2.agl1 < st2.agl0 - 3, st2);
  await keyPress('Space');
  const gl = await ev(() => { const g = window.__stormfall.game; g.update(0.05); return { state: g.state, gliderVisible: g.glider.visible, anim: g.rig.currentName }; });
  check('space_opens_glider', gl.state === 'glide' && gl.gliderVisible, gl);
  const landed = await ev(() => { const g = window.__stormfall.game; let n = 0; while (g.state === 'glide' && n < 600) { g.update(0.05); n++; } const p = g.player; const h = g.world.heightAt(p.pos.x, p.pos.z); return { state: g.state, glideSecs: +(n * 0.05).toFixed(1), grounded: p.grounded, y: +p.pos.y.toFixed(2), terrain: +h.toFixed(2), finite: [p.pos.x, p.pos.y, p.pos.z].every(Number.isFinite), agl: +(p.pos.y - h).toFixed(2) }; });
  check('lands_into_playing', landed.state === 'playing' && landed.grounded && landed.finite && landed.agl >= -0.05 && landed.agl < 3, landed);

  section('3. SANDBOX SETUP + MOVEMENT');
  const sb = await ev(() => {
    const g = window.__stormfall.game;
    g.bots.update = () => {};
    for (const b of g.bots.bots) { b.state = 'wait'; b.target = null; b.rig.root.visible = false; b.glider.visible = false; b.gunHolder.visible = false; }
    g.storm.timeLeft = 999;
    const spot = window.__qa.findFlat(-10, 20, 110);
    const y = window.__qa.teleport(spot.x, spot.z, 0, 0);
    window.__spot = spot;
    window.__qa.step(3);
    return { spot, y: +y.toFixed(2), yaw: g.player.yaw, state: g.state };
  });
  console.log('sandbox spot', JSON.stringify(sb));
  // W
  const w0 = await ev(() => { const g = window.__stormfall.game; g.player.pos.set(window.__spot.x, g.player.pos.y, window.__spot.z); g.player.vel.set(0, 0, 0); g.player.yaw = 0; g.player.pitch = 0; window.__p0 = g.player.pos.clone(); return true; });
  await keyDown('KeyW');
  const wMove = await ev(() => { const g = window.__stormfall.game; for (let i = 0; i < 12; i++) g.update(0.05); return { moved: +window.__p0.distanceTo(g.player.pos).toFixed(2), speed: +g.player.speedXZ.toFixed(2), anim: g.rig.currentName, grounded: g.player.grounded }; });
  await keyUp('KeyW');
  await step(4);
  check('move_forward_w', wMove.moved >= 2.0 && wMove.speed > 4.5, wMove);
  // sprint
  await ev(() => { const g = window.__stormfall.game; const s = window.__qa.findFlat(-10, 20, 110, { x: window.__spot.x, z: window.__spot.z, r: 10 }) || window.__spot; window.__spot = s; window.__qa.teleport(s.x, s.z, 0, 0); window.__p0 = g.player.pos.clone(); });
  await keyDown('ShiftLeft'); await keyDown('KeyW');
  const sp = await ev(() => { const g = window.__stormfall.game; for (let i = 0; i < 14; i++) g.update(0.05); return { speed: +g.player.speedXZ.toFixed(2), anim: g.rig.currentName, moved: +window.__p0.distanceTo(g.player.pos).toFixed(2) }; });
  await keyUp('KeyW'); await keyUp('ShiftLeft');
  await step(4);
  check('sprint_shift_w', sp.speed >= 7.8 && sp.anim === 'sprint', sp);
  // jump
  const j0 = await ev(() => { const g = window.__stormfall.game; return { y: +g.player.pos.y.toFixed(2), grounded: g.player.grounded }; });
  await keyDown('Space');
  const j1 = await ev(() => { const g = window.__stormfall.game; for (let i = 0; i < 3; i++) g.update(0.05); return { y: +g.player.pos.y.toFixed(2), vy: +g.player.vel.y.toFixed(2), grounded: g.player.grounded }; });
  await keyUp('Space');
  const j2 = await ev(() => { const g = window.__stormfall.game; for (let i = 0; i < 24; i++) g.update(0.05); return { y: +g.player.pos.y.toFixed(2), grounded: g.player.grounded, belowGround: +(g.player.pos.y - g.world.heightAt(g.player.pos.x, g.player.pos.z)).toFixed(2) }; });
  check('jump_rises_and_lands', j1.y > j0.y + 0.35 && !j1.grounded && j2.grounded && Math.abs(j2.y - j0.y) < 0.08, { before: j0, rising: j1, after: j2 });

  section('4. CHEST / LOOT / AUTO-PICKUP');
  const chestSetup = await ev(() => {
    const g = window.__stormfall.game, p = g.player;
    const chests = g.loot.chests.filter((c) => !c.opened);
    for (const c of chests) {
      for (const [ox, oz] of [[1.4, 0], [-1.4, 0], [0, 1.4], [0, -1.4], [1.1, 1.1], [-1.1, 1.1], [1.1, -1.1], [-1.1, -1.1], [1.9, 0], [0, 1.9]]) {
        const x = c.x + ox, z = c.z + oz;
        const probe = { x, y: c.y, z }; g.world.resolveMovement(probe, 0.45, 1.8, c.y, 0.5);
        if (Math.hypot(probe.x - x, probe.z - z) > 0.08) continue;
        const y = g.world.supportHeight(x, z, c.y + 1.3);
        if (Math.abs(y - c.y) > 1.0) continue;
        window.__chest = c; window.__qa.teleport(x, z, Math.atan2(c.x - x, c.z - z), 0, y); window.__qa.step(2);
        window.__chestSpot = { x, z, y: +y.toFixed(2), chestY: +c.y.toFixed(2), playerY: +p.pos.y.toFixed(2) };
        return { found: true, id: c.id, total: g.loot.chests.length, pickups: g.loot.pickups.length, opened: g.loot.chests.filter((k) => k.opened).length };
      }
    }
    return { found: false, total: g.loot.chests.length };
  });
  const prompt1 = await ev(() => { const el = document.getElementById('interact-prompt'); const info = window.__stormfall.game.loot.getInteractInfo(); return { hidden: el.classList.contains('hidden'), text: el.innerText.replace(/\s+/g, ' ').trim(), kind: info ? info.kind : null }; });
  check('chest_prompt_shows', chestSetup.found && prompt1.kind === 'chest' && !prompt1.hidden && /Open Chest/i.test(prompt1.text), { setup: chestSetup, prompt: prompt1 });
  await keyPress('KeyE');
  const chestRes = await ev(() => { const g = window.__stormfall.game; window.__qa.step(2); const c = window.__chest; const el = document.getElementById('interact-prompt'); return { chestsStat: g.stats.chests, opened: c.opened, pickups: g.loot.pickups.length, promptHidden: el.classList.contains('hidden'), toast: document.getElementById('toasts').innerText.replace(/\s+/g, ' ').trim().slice(0, 80) }; });
  check('chest_opens_with_e', chestRes.chestsStat === 1 && chestRes.opened && chestRes.pickups >= 4, chestRes);
  const chestLoot = await ev(() => { const g = window.__stormfall.game; const before = g.loot.pickups.length; for (let i = 0; i < 30; i++) g.update(0.05); const kinds = {}; let bad = 0; for (const p of g.loot.pickups) { if (![p.x, p.y, p.z].every(Number.isFinite)) bad++; kinds[p.item.kind] = (kinds[p.item.kind] || 0) + 1; } return { before, after: g.loot.pickups.length, picked: g.loot.pickups.filter((p) => p.picked).length, bad, kinds, weaponAt: g.weapons.map((w) => w ? w.defId : null), shieldCells: g.shieldCells, medkits: g.medkits, mats: g.mats }; });
  check('chest_loot_valid', chestLoot.bad === 0 && chestLoot.after >= 3, chestLoot);
  // explicit auto-pickup test
  const ap = await ev(() => {
    const g = window.__stormfall.game, p = g.player;
    g.shieldCells = 0; g.ammo.light = 0; g.mats.wood = 50; g.stats.materials = 0;
    g.loot.dropItem({ kind: 'heal', item: 'shieldCell', amount: 1 }, p.pos.x, p.pos.y + 0.2, p.pos.z, { settled: true });
    g.loot.dropItem({ kind: 'ammo', ammo: 'light', amount: 24 }, p.pos.x + 0.2, p.pos.y + 0.2, p.pos.z, { settled: true });
    g.loot.dropItem({ kind: 'mats', material: 'wood', amount: 12 }, p.pos.x - 0.2, p.pos.y + 0.2, p.pos.z, { settled: true });
    for (let i = 0; i < 20; i++) g.update(0.05); // age > 0.55 then pickup
    return { shieldCells: g.shieldCells, light: g.ammo.light, wood: g.mats.wood, matsStat: g.stats.materials };
  });
  check('auto_pickup_heal_ammo_mats', ap.shieldCells === 1 && ap.light === 24 && ap.wood === 62 && ap.matsStat >= 12, ap);

  section('5. WEAPONS: PICKUP / SHOOT / ADS / SCOPE / RELOAD / SWITCH / PICKAXE / HARVEST / HEAL');
  const wpSetup = await ev(() => {
    const g = window.__stormfall.game, p = g.player;
    const s = window.__qa.findFlatAvoid([window.__spot], -10, 20, 110); window.__spot = s; window.__qa.teleport(s.x, s.z, 0, 0);
    g.weapons = [null, null, null]; g.activeSlot = -1; g.gunKey = ''; g.gunModel = null; g.ammo = { light: 0, medium: 0, shells: 0, heavy: 0 };
    g.loot.dropItem({ kind: 'weapon', weapon: { defId: 'shotgun', rarity: 'rare', mag: 5 } }, p.pos.x + Math.sin(p.yaw) * 1.6, p.pos.y + 0.2, p.pos.z + Math.cos(p.yaw) * 1.6, { settled: true });
    window.__qa.step(14); // pickups become interactable after 0.5 s
    const el = document.getElementById('interact-prompt');
    return { hidden: el.classList.contains('hidden'), text: el.innerText.replace(/\s+/g, ' ').trim(), kind: g.loot.getInteractInfo()?.kind ?? null };
  });
  check('weapon_pickup_prompt', !wpSetup.hidden && wpSetup.kind === 'weapon' && /Pick up/i.test(wpSetup.text) && /Rare Thunder Pump/i.test(wpSetup.text), wpSetup);
  await keyPress('KeyE');
  const picked = await ev(() => { const g = window.__stormfall.game; window.__qa.step(2); const w = g.weapons[0]; return { slot0: w ? `${w.defId}:${w.rarity}:${w.mag}` : null, activeSlot: g.activeSlot, gunModel: !!g.gunModel, promptHidden: document.getElementById('interact-prompt').classList.contains('hidden') }; });
  check('weapon_picked_up', picked.slot0 === 'shotgun:rare:5' && picked.activeSlot === 0 && picked.gunModel, picked);
  // give loadout & target bot
  const setup = await ev(() => {
    const g = window.__stormfall.game, p = g.player;
    g.weapons = [{ defId: 'ar', rarity: 'rare', mag: 30 }, { defId: 'smg', rarity: 'common', mag: 30 }, { defId: 'sniper', rarity: 'epic', mag: 1 }];
    g.ammo = { light: 120, medium: 180, shells: 20, heavy: 8 };
    g.activeSlot = 0; g.gunKey = ''; g.refreshGunModel(); g.nextFireAt = 0;
    const bot = g.bots.bots[0];
    let placed = null;
    for (let k = 0; k < 12 && !placed; k++) {
      const a = p.yaw + (k * Math.PI) / 6;
      const bx = p.pos.x + Math.sin(a) * 9, bz = p.pos.z + Math.cos(a) * 9;
      const by = g.world.supportHeight(bx, bz, p.pos.y + 2.5);
      if (Math.abs(by - p.pos.y) > 1.4) continue;
      bot.pos.set(bx, by, bz); bot.state = 'ground'; bot.alive = true; bot.hp = 100; bot.shield = 0; bot.rig.root.visible = true; bot.rig.root.position.copy(bot.pos);
      const aim = window.__qa.aim(bx, by + 1.12, bz);
      g.updateCamera(0.016);
      const dir = { x: Math.sin(p.yaw) * Math.cos(p.pitch), y: Math.sin(p.pitch), z: Math.cos(p.yaw) * Math.cos(p.pitch) };
      const cam = g.camera.position;
      const dist = Math.hypot(bx - cam.x, by + 1.12 - cam.y, bz - cam.z);
      const hitB = g.bots.raycastBots(cam, dir, dist + 3);
      const hitW = g.world.raycastWorld(cam, dir, dist - 0.3, { harvest: false, terrain: true });
      if (hitB && hitB.bot === bot && !hitB.headshot && !hitW) placed = { bx: +bx.toFixed(2), by: +by.toFixed(2), bz: +bz.toFixed(2), dist: +dist.toFixed(1), aim };
    }
    window.__qa.step(1); // let camera settle with new yaw/pitch
    return { placed, bot: placed ? { name: bot.name, hp: bot.hp, state: bot.state } : null, active: g.activeSlot, weapon: g.weapons[g.activeSlot] };
  });
  check('target_bot_placed', !!setup.placed, setup);
  // shoot (hold LMB 2 steps)
  await mouseDown('left');
  const shot = await ev(() => {
    const g = window.__stormfall.game; const bot = g.bots.bots[0];
    for (let i = 0; i < 2; i++) g.update(0.05);
    return { botHp: +bot.hp.toFixed(1), botShield: +bot.shield.toFixed(1), mag: g.weapons[0].mag, dmgStat: +g.stats.damage.toFixed(1), hitmarker: document.getElementById('hitmarker').className, floats: document.getElementById('float-layer').children.length };
  });
  await mouseUp('left');
  check('shoot_hits_bot', shot.botHp < 100 && shot.mag < 30 && shot.dmgStat > 0, shot);
  check('hitmarker_and_damage_number', /show/.test(shot.hitmarker) && shot.floats > 0, { hitmarker: shot.hitmarker, floats: shot.floats });
  // ADS
  await ev(() => { const g = window.__stormfall.game; g.player.pitch = 0; g.bots.bots[0].hp = 100; });
  await mouseDown('right');
  const ads = await ev(() => { const g = window.__stormfall.game; for (let i = 0; i < 12; i++) g.update(0.05); return { fov: +g.camera.fov.toFixed(1), adsT: +g.adsT.toFixed(2), scoped: g.isScoped() }; });
  await mouseUp('right');
  check('ads_zooms', ads.fov < 60 && ads.fov > 45 && ads.adsT > 0.85, ads);
  // sniper scope
  await keyPress('Digit3');
  const sn0 = await ev(() => { const g = window.__stormfall.game; g.update(0.05); return { activeSlot: g.activeSlot, def: g.weapons[g.activeSlot]?.defId }; });
  await mouseDown('right');
  const scope = await ev(() => { const g = window.__stormfall.game; for (let i = 0; i < 10; i++) g.update(0.05); return { scoped: g.isScoped(), overlay: document.getElementById('scope-overlay').classList.contains('active'), fov: +g.camera.fov.toFixed(1), rigVisible: g.rig.root.visible }; });
  await mouseUp('right');
  const scopeOff = await ev(() => { const g = window.__stormfall.game; for (let i = 0; i < 8; i++) g.update(0.05); return { scoped: g.isScoped(), overlay: document.getElementById('scope-overlay').classList.contains('active'), fov: +g.camera.fov.toFixed(1), rigVisible: g.rig.root.visible }; });
  check('sniper_scope', sn0.def === 'sniper' && scope.scoped && scope.overlay && scope.fov <= 28 && scope.rigVisible === false, { slot: sn0, scope });
  check('scope_releases', !scopeOff.scoped && !scopeOff.overlay && scopeOff.rigVisible === true, scopeOff);
  // reload
  await keyPress('Digit1');
  const rel = await ev(() => {
    const g = window.__stormfall.game; g.weapons[0].mag = 10; g.ammo.medium = 100; g.activeSlot = 0; g.reloading = false;
    return { slot: g.activeSlot };
  });
  await keyPress('KeyR');
  const rel1 = await ev(() => { const g = window.__stormfall.game; g.update(0.05); return { reloading: g.reloading, label: document.getElementById('use-progress-label').innerText.trim(), hidden: document.getElementById('use-progress').classList.contains('hidden') }; });
  const rel2 = await ev(() => { const g = window.__stormfall.game; for (let i = 0; i < 50; i++) g.update(0.05); return { reloading: g.reloading, mag: g.weapons[0].mag, medium: g.ammo.medium }; });
  check('reload_refills_mag', rel1.reloading && /RELOAD/i.test(rel1.label) && rel2.mag === 30 && rel2.medium === 80 && !rel2.reloading, { during: rel1, after: rel2 });
  // weapon switching
  await keyPress('Digit2');
  const sw2 = await ev(() => { const g = window.__stormfall.game; g.update(0.05); return { slot: g.activeSlot, def: g.weapons[g.activeSlot]?.defId ?? null }; });
  await keyPress('Digit3');
  const sw3 = await ev(() => { const g = window.__stormfall.game; g.update(0.05); return { slot: g.activeSlot, def: g.weapons[g.activeSlot]?.defId ?? null }; });
  await keyPress('Digit1');
  const sw1 = await ev(() => { const g = window.__stormfall.game; g.update(0.05); return { slot: g.activeSlot, def: g.weapons[g.activeSlot]?.defId ?? null }; });
  check('weapon_switch_digits', sw2.def === 'smg' && sw2.slot === 1 && sw3.def === 'sniper' && sw3.slot === 2 && sw1.def === 'ar' && sw1.slot === 0, { d2: sw2, d3: sw3, d1: sw1 });
  // fire lockout cleared on switch
  await ev(() => { const g = window.__stormfall.game; g.nextFireAt = g.time + 5; g.weapons[0].mag = 30; });
  await keyPress('Digit2'); await keyPress('Digit1');
  const magBefore = await ev(() => window.__stormfall.game.weapons[0].mag);
  await mouseDown('left');
  const lockres = await ev(() => { const g = window.__stormfall.game; g.update(0.05); const m = g.weapons[0].mag; g.update(0.05); return { mag: m }; });
  await mouseUp('left');
  check('switch_clears_fire_lockout', lockres.mag < magBefore, { before: magBefore, after: lockres.mag });
  // pickaxe
  await keyPress('KeyF');
  const pk = await ev(() => { const g = window.__stormfall.game; g.update(0.05); return { activeSlot: g.activeSlot, pickVisible: g.pickHolder.visible, gunVisible: g.gunHolder.visible }; });
  check('pickaxe_with_f', pk.activeSlot === -1 && pk.pickVisible === true && pk.gunVisible === false, pk);
  // harvest rock/tree
  const hsSetup = await ev(() => {
    const g = window.__stormfall.game, p = g.player;
    const list = g.world.harvestables.filter((h) => h.active && h.kind !== 'car');
    for (const h of list.slice(0, 60)) {
      for (let k = 0; k < 10; k++) {
        const a = (k * Math.PI * 2) / 10; const d = h.radius + 1.25;
        const x = h.x + Math.cos(a) * d, z = h.z + Math.sin(a) * d;
        const probe = { x, y: h.y, z }; g.world.resolveMovement(probe, 0.45, 1.8, h.y, 0.5);
        if (Math.hypot(probe.x - x, probe.z - z) > 0.08) continue;
        const y = g.world.supportHeight(x, z, h.y + 1.5);
        if (Math.abs(y - h.y) > 1.6) continue;
        window.__harv = h; window.__qa.teleport(x, z, Math.atan2(h.x - x, h.z - z), 0);
        window.__qa.aim(h.x, h.y + Math.min(1.4, h.height * 0.5), h.z);
        g.player.pitch = Math.max(g.player.pitch, -0.5);
        g.nextSwingAt = 0;
        return { found: true, label: h.label, kind: h.kind, material: h.material, hp: h.hp };
      }
    }
    return { found: false, count: list.length };
  });
  const hb = await ev(() => { const g = window.__stormfall.game; return { mats: { ...g.mats }, stat: g.stats.materials }; });
  await mouseDown('left');
  await step(1);
  await mouseUp('left');
  await step(1);
  const ha = await ev(() => { const g = window.__stormfall.game; return { mats: { ...g.mats }, stat: g.stats.materials, hp: window.__harv.hp, active: window.__harv.active }; });
  const hMat = hsSetup.found ? hsSetup.material : null;
  check('harvest_adds_materials', hsSetup.found && ha.mats[hMat] > hb.mats[hMat] && ha.stat > hb.stat, { harv: hsSetup, before: hb.mats[hMat], after: ha.mats[hMat], statBefore: hb.stat, statAfter: ha.stat, hpAfter: ha.hp });
  // heal medkit
  const hMed = await ev(() => {
    const g = window.__stormfall.game, p = g.player;
    p.hp = 40; p.shield = 0; g.medkits = 1; g.shieldCells = 0; g.heal = null; if (g.buildMode) g.buildMode = false;
    return true;
  });
  await keyPress('KeyH');
  const med1 = await ev(() => { const g = window.__stormfall.game; g.update(0.05); return { healing: !!g.heal, kind: g.heal?.kind ?? null, medkits: g.medkits, label: document.getElementById('use-progress-label').innerText.trim() }; });
  const med2 = await ev(() => { const g = window.__stormfall.game; for (let i = 0; i < 50; i++) g.update(0.05); return { healing: !!g.heal, hp: g.player.hp, medkits: g.medkits }; });
  check('heal_medkit', med1.healing && med1.kind === 'med' && med1.medkits === 0 && /MEDKIT/i.test(med1.label) && !med2.healing && med2.hp === 90, { during: med1, after: med2 });
  // heal shield
  await ev(() => { const g = window.__stormfall.game, p = g.player; p.hp = 100; p.shield = 0; g.shieldCells = 2; g.medkits = 0; });
  await keyPress('KeyH');
  const sh1 = await ev(() => { const g = window.__stormfall.game; g.update(0.05); return { healing: !!g.heal, kind: g.heal?.kind ?? null, cells: g.shieldCells }; });
  const sh2 = await ev(() => { const g = window.__stormfall.game; for (let i = 0; i < 38; i++) g.update(0.05); return { healing: !!g.heal, shield: g.player.shield, cells: g.shieldCells }; });
  check('heal_shield_cell', sh1.healing && sh1.kind === 'shield' && sh1.cells === 1 && !sh2.healing && sh2.shield === 25, { during: sh1, after: sh2 });

  section('6. BUILD: Q / 4 PIECES / MATERIAL CYCLE / WALK ON FLOOR + RAMP');
  const bm = await ev(() => {
    const g = window.__stormfall.game, p = g.player;
    g.buildMode = false; g.builder.hideGhost();
    g.mats = { wood: 200, brick: 100, metal: 100 }; g.heal = null;
    const s = window.__qa.findFlatAvoid([window.__spot], -10, 20, 110); window.__spot = s; window.__qa.teleport(s.x, s.z, 0, 0);
    return { s };
  });
  await keyPress('KeyQ');
  const bmq = await ev(() => { const g = window.__stormfall.game; g.update(0.05); return { buildMode: g.buildMode, ghost: g.builder.ghostVisible, prompt: document.getElementById('interact-prompt').innerText.replace(/\s+/g, ' ').trim() }; });
  check('q_enters_build_mode', bmq.buildMode && bmq.ghost, bmq);
  const placedPieces = [];
  const plan = [['wall', 'Digit1', 'wood', 0], ['ramp', 'Digit3', 'brick', Math.PI / 2], ['floor', 'Digit2', 'brick', Math.PI], ['roof', 'Digit4', 'brick', -Math.PI / 2]];
  for (let i = 0; i < plan.length; i++) {
    const [type, key, mat, yaw] = plan[i];
    if (i > 0) await ev((yaw) => { const g = window.__stormfall.game; const s = window.__qa.findFlatAvoid(window.__usedSpots || [window.__spot], -10, 20, 110) || window.__spot; window.__usedSpots = window.__usedSpots || [window.__spot]; window.__usedSpots.push(s); window.__qa.teleport(s.x, s.z, yaw, 0); const old = document.getElementById('interact-prompt').innerText; window.__prevPrompt = old; }, yaw);
    if (i === 0) await ev(() => { window.__usedSpots = [window.__spot]; });
    if (i === 1) { await keyPress('KeyT'); }
    await keyPress(key);
    const before = await ev(() => { const g = window.__stormfall.game; g.update(0.05); return { pieces: g.builder.pieces.size, mats: { ...g.mats }, buildType: g.buildType, mat: g.buildMaterial, ghost: g.builder.ghostVisible, grounded: g.player.grounded }; });
    await mouseDown('left'); await step(1); await mouseUp('left'); await step(1);
    const after = await ev((type) => { const g = window.__stormfall.game; const list = g.builder.list(); const last = list[list.length - 1]; return { pieces: g.builder.pieces.size, mats: { ...g.mats }, lastType: last ? last.type : null, lastMat: last ? last.material : null, yaw: +g.player.yaw.toFixed(2) }; }, type);
    placedPieces.push({ type, key, mat, before, after, ok: after.pieces === before.pieces + 1 && after.lastType === type && after.lastMat === mat && after.mats[mat] === before.mats[mat] - 10 });
  }
  check('place_wall', placedPieces[0].ok, placedPieces[0]);
  check('material_cycle_t', placedPieces[1].before.mat === 'brick' && placedPieces[1].ok, placedPieces[1]);
  check('place_ramp', placedPieces[1].ok, placedPieces[1].after);
  check('place_floor', placedPieces[2].ok, placedPieces[2].after);
  check('place_roof', placedPieces[3].ok, placedPieces[3].after);
  await keyPress('KeyQ');
  const bmq2 = await ev(() => { const g = window.__stormfall.game; g.update(0.05); return { buildMode: g.buildMode, ghost: g.builder.ghostVisible }; });
  check('q_exits_build_mode', !bmq2.buildMode && !bmq2.ghost, bmq2);
  // walk onto a placed floor
  const floorTest = await (async () => {
    const s = await ev(() => { const g = window.__stormfall.game; g.mats = { wood: 200, brick: 200, metal: 200 }; const sp = window.__qa.findFlatAvoid(window.__usedSpots, -10, 20, 110); window.__qa.teleport(sp.x, sp.z, 0, 0); window.__floorSpot = sp; return sp; });
    await keyPress('KeyQ'); await keyPress('Digit2');
    await mouseDown('left'); await step(1); await mouseUp('left'); await step(1);
    await keyPress('KeyQ');
    const info = await ev(() => { const g = window.__stormfall.game; const p = g.player; const pcs = g.builder.list().filter((x) => x.type === 'floor'); const pc = pcs[pcs.length - 1]; window.__startY = p.pos.y; window.__startZ = p.pos.z; return { startY: +p.pos.y.toFixed(2), startZ: +p.pos.z.toFixed(2), floor: pc ? { cx: pc.cx, cy: +pc.cy.toFixed(2), cz: pc.cz } : null, grounded: p.grounded }; });
    await keyDown('KeyW');
    const res = await ev(() => { const g = window.__stormfall.game, p = g.player; for (let i = 0; i < 12; i++) g.update(0.05); return { y: +p.pos.y.toFixed(2), z: +p.pos.z.toFixed(2), dy: +(p.pos.y - window.__startY).toFixed(2), dz: +(p.pos.z - window.__startZ).toFixed(2), grounded: p.grounded }; });
    await keyUp('KeyW'); await step(2);
    return { s, info, res };
  })();
  check('walk_onto_floor', floorTest.info.floor && floorTest.res.dy >= 0.3 && floorTest.res.dy <= 0.5 && floorTest.res.grounded, floorTest);
  // walk up a placed ramp
  const rampTest = await (async () => {
    const s = await ev(() => { const g = window.__stormfall.game; const sp = window.__qa.findFlatAvoid([...window.__usedSpots, window.__floorSpot], -10, 20, 110); window.__qa.teleport(sp.x, sp.z, 0, 0); window.__rampSpot = sp; return sp; });
    await keyPress('KeyQ'); await keyPress('Digit3');
    await mouseDown('left'); await step(1); await mouseUp('left'); await step(1);
    await keyPress('KeyQ');
    const info = await ev(() => { const g = window.__stormfall.game; const p = g.player; const rps = g.builder.list().filter((x) => x.type === 'ramp'); const pc = rps[rps.length - 1]; window.__startY = p.pos.y; window.__startZ = p.pos.z; return { startY: +p.pos.y.toFixed(2), startZ: +p.pos.z.toFixed(2), ramp: pc ? { cx: pc.cx, cz: pc.cz, cy: +pc.cy.toFixed(2) } : null, grounded: p.grounded }; });
    await keyDown('KeyW');
    const res = await ev(() => { const g = window.__stormfall.game, p = g.player; let maxDy = 0; for (let i = 0; i < 18; i++) { g.update(0.05); maxDy = Math.max(maxDy, p.pos.y - window.__startY); } return { y: +p.pos.y.toFixed(2), z: +p.pos.z.toFixed(2), dy: +(p.pos.y - window.__startY).toFixed(2), maxDy: +maxDy.toFixed(2), grounded: p.grounded }; });
    await keyUp('KeyW'); await step(2);
    return { s, info, res };
  })();
  check('walk_up_ramp', rampTest.info.ramp && rampTest.res.maxDy > 1.5, rampTest);

  section('7. STORM DAMAGE + OVERLAY');
  const stormSetup = await ev(() => {
    const g = window.__stormfall.game, p = g.player;
    g.heal = null; g.buildMode = false; g.builder.hideGhost();
    p.hp = 100; p.shield = 0; p.alive = true;
    g.storm.currentCenter.set(0, 0); g.storm.currentRadius = 140; g.storm.phaseIndex = 0; g.storm.timeLeft = 999; g.storm.mode = 'wait'; g.storm.tickTimer = 0.02;
    let spot = null;
    for (let a = 0; a < 360 && !spot; a += 10) {
      for (const rad of [156, 165, 148]) {
        const x = Math.cos((a * Math.PI) / 180) * rad, z = Math.sin((a * Math.PI) / 180) * rad;
        if (Math.abs(x) > 184 || Math.abs(z) > 184) continue;
        const h = g.world.heightAt(x, z);
        if (h < 1.6 || Math.hypot(x + 70, z + 100) < 28) continue;
        spot = { x, z, h }; break;
      }
    }
    window.__qa.teleport(spot.x, spot.z, 0, 0);
    const outside = g.storm.isOutside(p.pos.x, p.pos.z);
    return { spot: { x: +spot.x.toFixed(1), z: +spot.z.toFixed(1) }, outside, tickTimer: g.storm.tickTimer, hp: p.hp };
  });
  const stormRes = await ev(() => { const g = window.__stormfall.game, p = g.player; for (let i = 0; i < 30; i++) g.update(0.05); return { hp: +p.hp.toFixed(1), outside: g.storm.isOutside(p.pos.x, p.pos.z), vignette: document.getElementById('storm-vignette').classList.contains('active'), dps: g.storm.dps, alive: p.alive }; });
  check('storm_damages_outside_player', stormSetup.outside && stormRes.hp < 100 && stormRes.vignette, { setup: stormSetup, after: stormRes });
  const stormIn = await ev(() => {
    const g = window.__stormfall.game, p = g.player;
    const ins = window.__qa.findFlat(0, -10, 60);
    window.__qa.teleport(ins.x, ins.z, 0, 0);
    p.hp = 90;
    for (let i = 0; i < 3; i++) g.update(0.05);
    const hp0 = p.hp; const v0 = document.getElementById('storm-vignette').classList.contains('active');
    for (let i = 0; i < 25; i++) g.update(0.05);
    return { inside: !g.storm.isOutside(p.pos.x, p.pos.z), vignette: v0, hp0: +hp0.toFixed(1), hp1: +p.hp.toFixed(1) };
  });
  check('storm_safe_inside_clears_overlay', stormIn.inside && !stormIn.vignette && Math.abs(stormIn.hp1 - stormIn.hp0) < 0.01, stormIn);
  await ev(() => { const g = window.__stormfall.game; g.storm.currentRadius = 236; g.storm.currentCenter.set(0, 0); g.storm.timeLeft = 999; });

  section('8. MAP / PAUSE / RESUME / EDGE CASES');
  await ev(() => { const g = window.__stormfall.game, p = g.player; g.player.hp = 100; g.player.shield = 0; window.__qa.teleport(window.__spot.x, window.__spot.z, 0, 0); });
  await keyPress('KeyM');
  const map1 = await ev(() => ({ open: !document.getElementById('map-overlay').classList.contains('hidden'), flag: window.__stormfall.game.mapOpen }));
  await keyPress('KeyM');
  const map2 = await ev(() => ({ open: !document.getElementById('map-overlay').classList.contains('hidden'), flag: window.__stormfall.game.mapOpen }));
  check('map_toggles_with_m', map1.open && map1.flag && !map2.open && !map2.flag, { opened: map1, closed: map2 });
  await keyPress('KeyM');
  await ev(() => { const g = window.__stormfall.game; g.mapOpen = true; document.getElementById('map-overlay').classList.remove('hidden'); });
  const mapPause = await ev(() => { const g = window.__stormfall.game; g.setPaused(true); g.update(0.05); return { mapHidden: document.getElementById('map-overlay').classList.contains('hidden'), mapOpen: g.mapOpen, paused: g.paused, pauseHidden: document.getElementById('pause-screen').classList.contains('hidden') }; });
  check('map_closes_on_pause', mapPause.paused && mapPause.mapHidden && !mapPause.mapOpen && !mapPause.pauseHidden, mapPause);
  await page.click('#btn-resume'); await sleep(120);
  const resumed = await ev(() => { const g = window.__stormfall.game; return { paused: g.paused, pauseHidden: document.getElementById('pause-screen').classList.contains('hidden') }; });
  check('resume_button', !resumed.paused && resumed.pauseHidden, resumed);
  // Pause when pointer lock ends (this is what Escape does natively while locked) or via Escape when unlocked
  const lockState = await ev(() => { const g = window.__stormfall.game; return { locked: document.pointerLockElement === g.canvas, hadLock: g.hadLock }; });
  if (lockState.locked) { await ev(() => document.exitPointerLock()); await sleep(250); } else { await keyPress('Escape'); await sleep(200); }
  const escPause = await ev(() => { const g = window.__stormfall.game; return { paused: g.paused, pauseHidden: document.getElementById('pause-screen').classList.contains('hidden'), hadLock: g.hadLock }; });
  check('pause_on_lock_exit_or_escape', escPause.paused && !escPause.pauseHidden, { via: lockState.locked ? 'exitPointerLock (native Escape equivalent)' : 'Escape key (unlocked)', lockState, escPause });
  if (escPause.paused) { await page.click('#btn-resume'); await sleep(150); } else { await ev(() => window.__stormfall.game.setPaused(false)); }
  // stuck keys after pause
  await ev(() => { const g = window.__stormfall.game; window.__qa.teleport(window.__spot.x, window.__spot.z, 0, 0); window.__pPre = g.player.pos.clone(); });
  await keyDown('KeyW'); await step(3);
  await ev(() => window.__stormfall.game.setPaused(true));
  await keyUp('KeyW');
  await page.click('#btn-resume'); await sleep(120);
  const stuck = await ev(() => { const g = window.__stormfall.game, p = g.player; const a = p.pos.clone(); for (let i = 0; i < 8; i++) g.update(0.05); return { movedAfterResume: +a.distanceTo(p.pos).toFixed(2), speed: +p.speedXZ.toFixed(2), keys: g.keys.size }; });
  check('no_stuck_input_after_pause', stuck.movedAfterResume < 0.4 && stuck.speed < 0.5 && stuck.keys === 0, stuck);
  // fire + build blocked while healing
  await ev(() => { const g = window.__stormfall.game, p = g.player; g.weapons[0] = { defId: 'ar', rarity: 'rare', mag: 30 }; g.activeSlot = 0; g.refreshGunModel(); g.nextFireAt = 0; p.hp = 50; p.shield = 0; g.medkits = 1; g.shieldCells = 0; g.heal = null; g.buildMode = false; });
  await keyPress('KeyH');
  await ev(() => { const g = window.__stormfall.game; g.update(0.05); });
  const healBefore = await ev(() => { const g = window.__stormfall.game; return { healing: !!g.heal, mag: g.weapons[0].mag }; });
  await keyPress('KeyQ');
  await mouseDown('left'); await step(3); await mouseUp('left');
  const healDuring = await ev(() => { const g = window.__stormfall.game; return { healing: !!g.heal, mag: g.weapons[0].mag, buildMode: g.buildMode }; });
  const healAfter = await ev(() => { const g = window.__stormfall.game; for (let i = 0; i < 50; i++) g.update(0.05); return { healing: !!g.heal, hp: g.player.hp }; });
  check('no_fire_or_build_while_healing', healBefore.healing && healDuring.mag === healBefore.mag && !healDuring.buildMode && !healAfter.healing && healAfter.hp === 100, { before: healBefore, during: healDuring, after: healAfter });
  // pause -> restart button creates a fresh match
  await ev(() => window.__stormfall.game.setPaused(true));
  const oldGameId = await ev(() => { window.__oldGame = window.__stormfall.game; return true; });
  await page.click('#btn-restart');
  await page.waitForFunction(() => window.__stormfall.mode === 'game' && window.__stormfall.game && window.__stormfall.game !== window.__oldGame, null, { timeout: 30000 });
  matchNo++;
  const restart = await ev(() => {
    const g = window.__stormfall.game;
    return { state: g.state, isNew: g !== window.__oldGame, mats: { ...g.mats }, pieces: g.builder.pieces.size, weapons: g.weapons.map((w) => !!w), aliveBots: g.bots.aliveCount(), pauseHidden: document.getElementById('pause-screen').classList.contains('hidden'), hudHidden: document.getElementById('hud').classList.contains('hidden'), stats: { ...g.stats } };
  });
  check('pause_restart_starts_fresh_match', restart.isNew && restart.state === 'bus' && restart.mats.wood === 40 && restart.mats.brick === 20 && restart.mats.metal === 20 && restart.pieces === 0 && restart.weapons.every((w) => !w) && restart.aliveBots === 23 && restart.pauseHidden && !restart.hudHidden, restart);

  section('9. BOT SIMULATION (fresh match, player protected, up to 120 game-seconds)');
  const simStart = await dropAndLandProtected();
  check('sim_landed', simStart.state === 'playing', simStart);
  const simInit = await ev(() => {
    const g = window.__stormfall.game, p = g.player;
    g.damagePlayer = () => {};
    g.applyStormDamage = () => {};
    window.__sim = { stormDamagedEvents: 0, stormDamagedBots: new Set(), sawSky: 0, sawGround: 0, minWait: 99, chestsMax: 0, piecesMax: 0, minAlive: 23, maxPhase: 0, minRadius: 236, builtBefore: g.builder.pieces.size, deathsAt: {} };
    const orig = g.bots.damageBotByStorm.bind(g.bots);
    g.bots.damageBotByStorm = (b, dps) => { if (b.alive && b.state === 'ground' && g.storm.isOutside(b.pos.x, b.pos.z)) { window.__sim.stormDamagedEvents++; window.__sim.stormDamagedBots.add(b.id); } return orig(b, dps); };
    // move player close to the island centre so the player is not an easy kill target and stays alive (damage is stubbed anyway)
    return { t: +g.matchTime.toFixed(1), state: g.state, alive: g.bots.aliveCount(), wait: g.bots.bots.filter((b) => b.state === 'wait').length, pieces: g.builder.pieces.size };
  });
  console.log('sim init', JSON.stringify(simInit));
  let simThrew = null; let lastSnap = null; const simSnaps = [];
  const simWall0 = Date.now();
  try {
    for (let k = 0; k < 26; k++) {
      const snap = await ev(() => {
        const g = window.__stormfall.game, p = g.player, b = g.bots.bots, S = window.__sim;
        for (let i = 0; i < 100; i++) { if (g.state !== 'playing') break; g.update(0.05); }
        const alive = b.filter((x) => x.alive);
        const wait = alive.filter((x) => x.state === 'wait').length;
        const sky = alive.filter((x) => x.state === 'skydive').length;
        const ground = alive.filter((x) => x.state === 'ground').length;
        if (wait > 0) S.sawSky = 1;
        if (sky > 0) S.sawSky = 1;
        if (ground > 0) S.sawGround = 1;
        S.minWait = Math.min(S.minWait, wait);
        S.chestsMax = Math.max(S.chestsMax, g.loot.chests.filter((c) => c.opened).length);
        S.piecesMax = Math.max(S.piecesMax, g.builder.pieces.size);
        S.minAlive = Math.min(S.minAlive, alive.length);
        S.maxPhase = Math.max(S.maxPhase, g.storm.phaseIndex);
        S.minRadius = Math.min(S.minRadius, g.storm.currentRadius);
        let nan = 0;
        if (![p.pos.x, p.pos.y, p.pos.z, p.yaw, p.pitch].every(Number.isFinite)) nan++;
        for (const x of b) if (![x.pos.x, x.pos.y, x.pos.z].every(Number.isFinite)) nan++;
        return {
          t: +g.matchTime.toFixed(1), state: g.state, endWon: g.endWon, alive: alive.length, wait, sky, ground,
          hp: Math.round(p.hp), opened: g.loot.chests.filter((c) => c.opened).length, pieces: g.builder.pieces.size,
          picked: g.loot.pickups.filter((x) => x.picked).length, elims: g.stats.eliminations,
          storm: `${g.storm.phaseIndex + 1}/${g.storm.mode}:r${Math.round(g.storm.currentRadius)}:${Math.round(g.storm.timeLeft)}`,
          stormEvents: S.stormDamagedEvents, stormBots: S.stormDamagedBots.size, nan,
          botModes: alive.reduce((m, x) => { m[x.mode] = (m[x.mode] || 0) + 1; return m; }, {}),
        };
      });
      lastSnap = snap; simSnaps.push(snap);
      if (k % 3 === 0 || snap.state !== 'playing') console.log('  sim', JSON.stringify(snap));
      if (snap.state !== 'playing') break;
    }
  } catch (e) { simThrew = String(e).slice(0, 300); }
  const simWallMs = Date.now() - simWall0;
  const sim = await ev(() => { const g = window.__stormfall.game, S = window.__sim; return { sawSky: S.sawSky, sawGround: S.sawGround, minWait: S.minWait, chestsMax: S.chestsMax, piecesMax: S.piecesMax, minAlive: S.minAlive, maxPhase: S.maxPhase, minRadius: +S.minRadius.toFixed(1), stormEvents: S.stormDamagedEvents, stormBots: S.stormDamagedBots.size, killfeed: document.getElementById('killfeed').children.length }; });
  console.log('sim summary', JSON.stringify({ ...sim, wallMs: simWallMs, chunks: simSnaps.length, threw: simThrew, last: lastSnap }));
  check('bots_leave_bus', sim.sawSky === 1 && sim.minWait === 0, { sawSky: sim.sawSky, minWait: sim.minWait });
  check('bots_land_and_roam', sim.sawGround === 1, { sawGround: sim.sawGround });
  check('bots_open_chests', sim.chestsMax >= 1, { chestsMax: sim.chestsMax });
  check('bots_build_walls', sim.piecesMax >= 1, { piecesMax: sim.piecesMax });
  check('bots_fight_and_die', sim.minAlive < 23, { minAlive: sim.minAlive, killfeed: sim.killfeed });
  check('storm_advances', sim.maxPhase >= 1 && sim.minRadius < 236, { maxPhase: sim.maxPhase, minRadius: sim.minRadius });
  check('storm_damages_bots_outside', sim.stormEvents >= 1, { events: sim.stormEvents, bots: sim.stormBots });
  check('sim_no_nan_or_exception', !simThrew && simSnaps.every((s) => s.nan === 0), { threw: simThrew, nans: simSnaps.reduce((a, s) => a + s.nan, 0) });
  console.log('sim timeline (t, alive, ground, chests, pieces, storm):', JSON.stringify(simSnaps.map((s) => [s.t, s.alive, s.ground, s.opened, s.pieces, s.storm])));

  section('10. VICTORY / PLAY AGAIN / DEFEAT / MENU / SECOND MATCH');
  const vic = await ev(() => {
    window.__stormfall.startMatch();
    const g = window.__stormfall.game;
    g.damagePlayer = () => {};
    g.dropFromBus();
    let n = 0; while (g.state !== 'playing' && g.state !== 'ended' && n < 900) { g.update(0.05); n++; }
    delete g.damagePlayer;
    const before = { state: g.state, bots: g.bots.aliveCount() };
    for (const b of g.bots.bots) if (b.alive) g.bots.damageBot(b, 99999, 'player', { weaponName: 'QA' });
    const afterKill = { state: g.state, endWon: g.endWon, elims: g.stats.eliminations, alive: g.bots.aliveCount() };
    for (let i = 0; i < 60; i++) g.update(0.05);
    const es = document.getElementById('end-screen');
    return {
      before, afterKill, state: g.state,
      endHidden: es.classList.contains('hidden'), title: document.getElementById('end-title').innerText.trim(),
      placement: document.getElementById('end-placement').innerText.replace(/\s+/g, ' ').trim(), subtitle: document.getElementById('end-subtitle').innerText.trim(),
      stats: [...document.querySelectorAll('.end-stat')].map((e) => e.innerText.replace(/\s+/g, ' ').trim()),
      hudHidden: document.getElementById('hud').classList.contains('hidden'), oldGame: true,
    };
  });
  await ev(() => { window.__vicGame = window.__stormfall.game; });
  check('victory_when_all_bots_dead', vic.afterKill.state === 'ended' && vic.afterKill.endWon === true && vic.afterKill.alive === 0, { before: vic.before, after: vic.afterKill });
  check('victory_end_screen', !vic.endHidden && /STORM CHAMPION!/i.test(vic.title) && /#1\s+OF\s+24/i.test(vic.placement) && vic.hudHidden, { title: vic.title, placement: vic.placement, subtitle: vic.subtitle, stats: vic.stats, hudHidden: vic.hudHidden });
  await page.click('#btn-again'); await sleep(200);
  await page.waitForFunction(() => window.__stormfall.mode === 'game' && window.__stormfall.game && window.__stormfall.game !== window.__vicGame, null, { timeout: 30000 });
  matchNo++;
  const again = await ev(() => {
    const g = window.__stormfall.game; const c = g.loot.chests;
    return {
      state: g.state, bots: g.bots.bots.length, aliveBots: g.bots.aliveCount(), hp: g.player.hp, shield: g.player.shield,
      mats: { ...g.mats }, weapons: g.weapons.map((w) => !!w), activeSlot: g.activeSlot, shieldCells: g.shieldCells, medkits: g.medkits,
      stats: { ...g.stats }, pieces: g.builder.pieces.size, phase: g.storm.phaseIndex, chestsOpened: c.filter((k) => k.opened).length, chestsTotal: c.length,
      endHidden: document.getElementById('end-screen').classList.contains('hidden'), hudHidden: document.getElementById('hud').classList.contains('hidden'), buildMode: g.buildMode,
    };
  });
  check('play_again_resets_state', again.state === 'bus' && again.bots === 23 && again.aliveBots === 23 && again.hp === 100 && again.mats.wood === 40 && again.mats.brick === 20 && again.mats.metal === 20 && again.weapons.every((w) => !w) && again.activeSlot === -1 && again.shieldCells === 0 && again.medkits === 0 && again.stats.chests === 0 && again.stats.eliminations === 0 && again.pieces === 0 && again.phase === 0 && again.chestsOpened === 0 && again.endHidden && !again.hudHidden && !again.buildMode, again);
  // Defeat
  const def = await ev(() => {
    const g = window.__stormfall.game;
    g.damagePlayer = () => {};
    g.dropFromBus();
    let n = 0; while (g.state !== 'playing' && g.state !== 'ended' && n < 900) { g.update(0.05); n++; }
    delete g.damagePlayer;
    const pre = { state: g.state, hp: g.player.hp, aliveBots: g.bots.aliveCount() };
    g.damagePlayer(500, { name: 'NovaKite', x: g.player.pos.x + 5, z: g.player.pos.z }, { weaponName: 'Rare Sentinel AR' });
    const mid = { state: g.state, endWon: g.endWon, killer: g.killerName, alive: g.player.alive, hp: g.player.hp };
    for (let i = 0; i < 45; i++) g.update(0.05);
    const es = document.getElementById('end-screen');
    return { pre, mid, endHidden: es.classList.contains('hidden'), title: document.getElementById('end-title').innerText.trim(), placement: document.getElementById('end-placement').innerText.replace(/\s+/g, ' ').trim(), subtitle: document.getElementById('end-subtitle').innerText.trim(), stats: [...document.querySelectorAll('.end-stat')].map((e) => e.innerText.replace(/\s+/g, ' ').trim()), hudHidden: document.getElementById('hud').classList.contains('hidden') };
  });
  check('defeat_on_lethal_damage', def.pre.state === 'playing' && def.mid.state === 'ended' && def.mid.endWon === false && def.mid.killer === 'NovaKite' && def.mid.alive === false && def.mid.hp === 0, { pre: def.pre, mid: def.mid });
  check('defeat_end_screen', !def.endHidden && /ELIMINATED/i.test(def.title) && /#\d+\s+OF\s+24/i.test(def.placement) && /NovaKite/.test(def.subtitle) && def.hudHidden, { title: def.title, placement: def.placement, subtitle: def.subtitle, stats: def.stats, hudHidden: def.hudHidden });
  await page.click('#btn-menu'); await sleep(250);
  const menuBack = await ev(() => ({ mode: window.__stormfall.mode, game: !!window.__stormfall.game, menuHidden: document.getElementById('menu-screen').classList.contains('hidden'), endHidden: document.getElementById('end-screen').classList.contains('hidden'), pauseHidden: document.getElementById('pause-screen').classList.contains('hidden'), hudHidden: document.getElementById('hud').classList.contains('hidden') }));
  check('main_menu_returns_to_menu', menuBack.mode === 'menu' && !menuBack.game && !menuBack.menuHidden && menuBack.endHidden && menuBack.pauseHidden && menuBack.hudHidden, menuBack);
  await startViaButton();
  const match5 = await ev(() => { const g = window.__stormfall.game; g.update(0.05); return { state: g.state, bots: g.bots.bots.length, alive: g.bots.aliveCount() + 1, mats: { ...g.mats }, menuHidden: document.getElementById('menu-screen').classList.contains('hidden'), hudHidden: document.getElementById('hud').classList.contains('hidden') }; });
  check('second_match_from_menu', match5.state === 'bus' && match5.bots === 23 && match5.alive === 24 && match5.mats.wood === 40 && match5.menuHidden && !match5.hudHidden, match5);
  await step(4);
  // Escape pauses a fresh match that never captured the mouse (no pointer lock yet)
  const preEsc = await ev(() => { const g = window.__stormfall.game; return { locked: document.pointerLockElement === g.canvas, hadLock: g.hadLock }; });
  await keyPress('Escape'); await sleep(200);
  const esc2 = await ev(() => { const g = window.__stormfall.game; return { paused: g.paused, pauseHidden: document.getElementById('pause-screen').classList.contains('hidden') }; });
  check('escape_pauses_when_unlocked', !preEsc.locked && !preEsc.hadLock && esc2.paused && !esc2.pauseHidden, { preEsc, esc2 });
  if (esc2.paused) { await page.click('#btn-resume'); await sleep(150); }
  const esc2r = await ev(() => { const g = window.__stormfall.game; return { paused: g.paused, pauseHidden: document.getElementById('pause-screen').classList.contains('hidden') }; });
  check('resume_after_escape_pause', !esc2r.paused && esc2r.pauseHidden, esc2r);

  section('CONSOLE / PAGE ERRORS');
  console.log('console errors:', consoleErrors.length, JSON.stringify(consoleErrors.slice(0, 10)));
  console.log('page errors:', pageErrors.length, JSON.stringify(pageErrors.slice(0, 10)));
  console.log('other warnings:', consoleWarnings.length, JSON.stringify(consoleWarnings.slice(0, 6)));
  check('no_console_errors', consoleErrors.length === 0, { count: consoleErrors.length, first: consoleErrors.slice(0, 3) });
  check('no_page_errors', pageErrors.length === 0, { count: pageErrors.length, first: pageErrors.slice(0, 3) });
} catch (err) {
  console.log('FATAL TEST HARNESS ERROR:', String(err && err.stack ? err.stack : err).slice(0, 1200));
  failed++;
  results.push({ name: 'harness', ok: false, detail: String(err).slice(0, 400) });
  console.log('console errors so far:', JSON.stringify(consoleErrors.slice(0, 8)));
  console.log('page errors so far:', JSON.stringify(pageErrors.slice(0, 8)));
} finally {
  await browser.close().catch(() => {});
}
console.log(`\nSUMMARY passed=${passed} failed=${failed} matches_started=${matchNo}`);
const failedNames = results.filter((r) => !r.ok).map((r) => r.name);
if (failedNames.length) console.log('FAILED CHECKS: ' + failedNames.join(', '));
process.exitCode = failed ? 1 : 0;
