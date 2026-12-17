import * as THREE from 'three';
import type { Game } from './game';
import { CharacterRig, createGlider } from './characters';
import { createWeaponModel } from './assets';
import {
  AMMO_INFO, BOT_NAMES, BUS_ALTITUDE, POND, TOTAL_COMBATANTS, WEAPONS, rarityOf, type PoiDef,
} from './config';
import { RNG, TAU, angleDelta, clamp, dampAngle, weightedPick } from './utils';
import { rollWeapon, type Chest, type LootItem, type WeaponInstance } from './loot';

export type BotTarget = Bot | 'player' | null;

export interface Bot {
  id: number;
  name: string;
  charId: string;
  rig: CharacterRig;
  gunHolder: THREE.Group;
  gunModel: THREE.Group | null;
  glider: THREE.Group;
  pos: THREE.Vector3;
  yaw: number;
  hp: number;
  maxHp: number;
  shield: number;
  alive: boolean;
  state: 'wait' | 'skydive' | 'ground' | 'dead';
  dropAt: number;
  landPos: THREE.Vector3;
  dropStart: THREE.Vector3;
  dropT0: number;
  dropDur: number;
  weapon: WeaponInstance;
  skill: number;
  mode: 'roam' | 'loot' | 'fight' | 'heal';
  target: BotTarget;
  targetSince: number;
  targetLastSeen: number;
  lastKnown: THREE.Vector3;
  thinkAt: number;
  nextShotAt: number;
  burstEnd: number;
  nextBurstAt: number;
  reloadUntil: number;
  reloading: boolean;
  reactionUntil: number;
  hunterGraceUntil: number;
  goal: THREE.Vector3;
  goalUntil: number;
  goalKind: 'roam' | 'loot' | 'storm';
  chestTarget: Chest | null;
  chestArriveAt: number;
  chestOpening: boolean;
  hasLooted: boolean;
  strafeDir: number;
  strafeUntil: number;
  stuckPos: THREE.Vector3;
  stuckTimer: number;
  stuckCount: number;
  unstickUntil: number;
  unstickX: number;
  unstickZ: number;
  healUntil: number;
  healCdUntil: number;
  buildCdUntil: number;
  kills: number;
  lastHitAt: number;
  lastHitByPlayer: boolean;
  deathAt: number;
  landTime: number;
  speedNow: number;
  lootTarget: PoiDef;
}

const EYE = 1.55;
const CHEST = 1.12;

export class BotManager {
  bots: Bot[] = [];
  private game: Game;
  private world: Game['world'];
  private rng: RNG;
  private eye = new THREE.Vector3();
  private aim = new THREE.Vector3();
  private tmp2 = new THREE.Vector2();

  constructor(game: Game) {
    this.game = game;
    this.world = game.world;
    this.rng = new RNG((Math.random() * 0xffffffff) >>> 0);
    const count = TOTAL_COMBATANTS - 1;
    const names = this.rng.shuffle([...BOT_NAMES]).slice(0, count);
    const chars = this.rng.shuffle([...game.pack.characters.keys()].filter((c) => c !== game.playerCharId));
    for (let i = 0; i < count; i++) {
      this.bots.push(this.createBot(i, names[i], chars[i % chars.length]));
    }
  }

  private isWaterOrVoid(x: number, z: number): boolean {
    if (Math.hypot(x, z) > 182) return true;
    if (this.world.heightAt(x, z) < 0.85) return true;
    if (Math.hypot(x - POND.x, z - POND.z) < POND.radius * 0.86) return true;
    return false;
  }

  private findLanding(px: number, pz: number, maxR: number, self: Bot | null): THREE.Vector3 {
    // Two passes: a close ring first, then a wider ring if the area is crowded.
    for (let pass = 0; pass < 2; pass++) {
      const radius = pass === 0 ? maxR : maxR * 1.8;
      const tries = pass === 0 ? 24 : 20;
      const exclScale = pass === 0 ? 0.82 : 0.7;
      for (let i = 0; i < tries; i++) {
        const a = this.rng.range(0, TAU);
        const r = Math.sqrt(this.rng.next()) * radius;
        const x = px + Math.cos(a) * r, z = pz + Math.sin(a) * r;
        if (this.isWaterOrVoid(x, z)) continue;
        let bad = false;
        for (const e of this.world.exclusions) if (Math.hypot(x - e.x, z - e.z) < e.r * exclScale) { bad = true; break; }
        if (bad) continue;
        for (const b of this.bots) {
          if (b === self || !b.alive) continue;
          const bx = b.landPos.x - x, bz = b.landPos.z - z;
          if (bx * bx + bz * bz < 25) { bad = true; break; }
        }
        if (bad) continue;
        return new THREE.Vector3(x, this.world.heightAt(x, z), z);
      }
    }
    return new THREE.Vector3(px, this.world.heightAt(px, pz), pz);
  }

  private createBot(i: number, name: string, charId: string): Bot {
    const pack = this.game.pack;
    const rig = new CharacterRig(pack.characters.get(charId)!, 1.84);
    rig.root.visible = false;
    rig.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.castShadow = true; });
    this.world.scene.add(rig.root);
    const glider = createGlider(this.rng.chance(0.5) ? 0xffd23f : 0x5be6ff, this.rng.chance(0.5) ? 0xff5aa2 : 0x7cf1c8);
    glider.visible = false;
    glider.position.y = 0.2;
    rig.root.add(glider);
    const gunHolder = new THREE.Group();
    gunHolder.position.set(-0.33, 1.17, 0.38);
    rig.root.add(gunHolder);

    const poi = weightedPick(this.world.pois, (p) => p.botWeight, () => this.rng.next());
    const landPos = this.findLanding(poi.x, poi.z, poi.radius * 0.68, null);
    const dropAt = 0.045 + (0.84 * (i + this.rng.next())) / (TOTAL_COMBATANTS - 1);
    const bot: Bot = {
      id: i + 1, name, charId, rig, gunHolder, gunModel: null, glider,
      pos: new THREE.Vector3(0, BUS_ALTITUDE, 0), yaw: this.rng.range(0, TAU),
      hp: 100, maxHp: 100, shield: this.rng.chance(0.38) ? this.rng.pick([25, 50]) : 0,
      alive: true, state: 'wait', dropAt, landPos, dropStart: new THREE.Vector3(),
      dropT0: 0, dropDur: 8,
      weapon: rollWeapon(() => this.rng.next(), false),
      skill: this.rng.range(0.5, 0.87),
      mode: 'roam', target: null, targetSince: 0, targetLastSeen: -99, lastKnown: new THREE.Vector3(),
      thinkAt: 0, nextShotAt: 0, burstEnd: 0, nextBurstAt: 0, reloadUntil: 0, reloading: false, reactionUntil: 0, hunterGraceUntil: 0,
      goal: new THREE.Vector3(poi.x, poi.height, poi.z), goalUntil: 0, goalKind: 'roam',
      chestTarget: null, chestArriveAt: 0, chestOpening: false, hasLooted: false,
      strafeDir: this.rng.chance(0.5) ? 1 : -1, strafeUntil: 0,
      stuckPos: new THREE.Vector3(), stuckTimer: 0, stuckCount: 0, unstickUntil: 0, unstickX: 0, unstickZ: 0,
      healUntil: 0, healCdUntil: 0, buildCdUntil: this.rng.range(1, 5),
      kills: 0, lastHitAt: -99, lastHitByPlayer: false, deathAt: 0, landTime: 0, speedNow: 0, lootTarget: poi,
    };
    this.setWeaponModel(bot);
    return bot;
  }

  private setWeaponModel(bot: Bot): void {
    if (bot.gunModel) bot.gunHolder.remove(bot.gunModel);
    const def = WEAPONS[bot.weapon.defId];
    const wm = createWeaponModel(this.game.pack, def.model, def.holdScale);
    wm.group.scale.multiplyScalar(1.35);
    wm.group.position.set(0.02, 0.03, 0.04);
    wm.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.castShadow = true; });
    bot.gunHolder.add(wm.group);
    bot.gunModel = wm.group;
  }

  aliveCount(): number {
    let n = 0;
    for (const b of this.bots) if (b.alive) n++;
    return n;
  }

  // ------------------------------------------------------------------ drop phase

  assignHunters(playerPos: THREE.Vector3): void {
    const busT = this.game.busT;
    const waiting = this.bots.filter((b) => b.alive && b.state === 'wait' && b.dropAt > busT + 0.035).sort((a, b) => a.dropAt - b.dropAt);
    // Two nearby rivals give early action without overwhelming a new player.
    const hunterCount = 2;
    const chosen = waiting.slice(0, hunterCount);
    for (const bot of chosen) {
      bot.landPos = this.findLanding(playerPos.x, playerPos.z, 28, bot);
      if (Math.hypot(bot.landPos.x - playerPos.x, bot.landPos.z - playerPos.z) < 14) {
        bot.landPos = this.findLanding(playerPos.x, playerPos.z, 34, bot);
      }
      bot.dropAt = Math.min(bot.dropAt, busT + 0.08 + this.rng.range(0, 0.12));
      bot.goal.copy(bot.landPos);
      // Give the player time to land and grab a weapon before the hunters open fire.
      bot.hunterGraceUntil = this.game.time + 6;
    }
    // Redirect a bot that is already in the air near the player for early action.
    if (chosen.length < hunterCount) {
      const airborne = this.bots.filter((b) => b.alive && b.state === 'skydive' && this.game.time - b.dropT0 < b.dropDur * 0.55).slice(0, hunterCount - chosen.length);
      for (const bot of airborne) {
        const lp = this.findLanding(playerPos.x, playerPos.z, 30, bot);
        bot.landPos.copy(lp);
        bot.goal.copy(lp);
        bot.hunterGraceUntil = this.game.time + 6;
      }
    }
  }

  private startDrop(bot: Bot, time: number): void {
    bot.state = 'skydive';
    this.game.getBusPointAt(bot.dropAt, bot.dropStart);
    bot.dropStart.y = BUS_ALTITUDE;
    bot.pos.copy(bot.dropStart);
    const groundY = this.world.heightAt(bot.landPos.x, bot.landPos.z);
    bot.landPos.y = groundY;
    bot.dropT0 = time;
    const horiz = Math.hypot(bot.landPos.x - bot.dropStart.x, bot.landPos.z - bot.dropStart.z);
    const vert = BUS_ALTITUDE - groundY;
    bot.dropDur = clamp(Math.max(horiz / 15, vert / 18), 5.0, 10.5);
    bot.rig.root.visible = true;
    bot.rig.root.position.copy(bot.pos);
    bot.glider.visible = false;
    bot.gunHolder.visible = false;
    bot.rig.play('sprint', { loop: true, force: true, fade: 0 });
    bot.yaw = Math.atan2(bot.landPos.x - bot.dropStart.x, bot.landPos.z - bot.dropStart.z);
    bot.rig.root.rotation.y = bot.yaw;
  }

  private updateDrop(bot: Bot, dt: number, time: number): void {
    const t = clamp((time - bot.dropT0) / bot.dropDur, 0, 1);
    const e = 1 - Math.pow(1 - t, 1.25);
    bot.pos.x = bot.dropStart.x + (bot.landPos.x - bot.dropStart.x) * t;
    bot.pos.z = bot.dropStart.z + (bot.landPos.z - bot.dropStart.z) * t;
    bot.pos.y = bot.dropStart.y + (bot.landPos.y - bot.dropStart.y) * e;
    const wantYaw = Math.atan2(bot.landPos.x - bot.dropStart.x, bot.landPos.z - bot.dropStart.z);
    bot.yaw = wantYaw;
    bot.rig.root.position.copy(bot.pos);
    bot.rig.root.rotation.y = bot.yaw;
    if (t > 0.42) {
      bot.glider.visible = true;
      bot.rig.play('holding-both', { loop: true, fade: 0.25 });
    }
    if (t >= 1) {
      bot.state = 'ground';
      bot.pos.y = this.world.supportHeight(bot.pos.x, bot.pos.z, bot.landPos.y + 0.6);
      bot.rig.root.position.copy(bot.pos);
      bot.glider.visible = false;
      bot.gunHolder.visible = true;
      bot.rig.play('holding-right', { loop: true, fade: 0.2, force: true });
      bot.landTime = time;
      bot.thinkAt = time + this.rng.range(0.2, 0.6);
      bot.mode = 'roam';
      bot.goal.copy(bot.landPos);
      bot.goalKind = 'roam';
      bot.goalUntil = 0;
      bot.target = null;
      bot.stuckPos.copy(bot.pos);
      this.game.fx.burst({ x: bot.pos.x, y: bot.pos.y + 0.15, z: bot.pos.z }, {
        count: 7, colors: ['#eadfc4', '#d8c9a8'], speed: [1, 3], size: [0.07, 0.15], life: [0.2, 0.45], gravity: -5, up: 1.2,
      });
      const d = bot.pos.distanceTo(this.game.player.pos);
      if (d < 26) this.game.audio.sfx('land', { vol: clamp(1 - d / 26, 0, 0.8) * 0.7, rate: 1.1 });
    }
  }

  // ------------------------------------------------------------------ ground AI

  update(dt: number, time: number): void {
    for (const bot of this.bots) {
      if (!bot.alive) {
        if (bot.rig.root.visible) {
          bot.rig.update(dt);
          if (time - bot.deathAt > 2.4) bot.rig.root.visible = false;
        }
        continue;
      }
      if (bot.state === 'wait') {
        if (this.game.busT >= bot.dropAt) this.startDrop(bot, time);
      } else if (bot.state === 'skydive') {
        this.updateDrop(bot, dt, time);
        bot.rig.update(dt);
      } else if (bot.state === 'ground') {
        this.updateGround(bot, dt, time);
      }
    }
  }

  private validRoamPoint(x: number, z: number): boolean {
    if (this.isWaterOrVoid(x, z)) return false;
    for (const e of this.world.exclusions) {
      if (Math.hypot(x - e.x, z - e.z) < e.r * 0.9) return false;
    }
    return true;
  }

  private pickRoamGoal(bot: Bot, useNext: boolean): void {
    const storm = this.game.storm;
    for (let i = 0; i < 10; i++) {
      let x: number, z: number;
      if (useNext || this.rng.chance(0.55)) {
        storm.safePoint(this.tmp2, useNext ? 0.6 : 0.85);
        x = this.tmp2.x; z = this.tmp2.y;
      } else {
        const a = this.rng.range(0, TAU), r = this.rng.range(12, 34);
        x = bot.pos.x + Math.cos(a) * r;
        z = bot.pos.z + Math.sin(a) * r;
      }
      if (!this.validRoamPoint(x, z)) continue;
      // stay inside the next circle when it matters
      const limit = Math.max(6, storm.nextRadius - 1);
      const dNext = Math.hypot(x - storm.nextCenter.x, z - storm.nextCenter.y);
      if (dNext > limit) {
        const k = limit / dNext;
        x = storm.nextCenter.x + (x - storm.nextCenter.x) * k;
        z = storm.nextCenter.y + (z - storm.nextCenter.y) * k;
        if (!this.validRoamPoint(x, z)) continue;
      }
      bot.goal.set(x, this.world.heightAt(x, z), z);
      return;
    }
    storm.safePoint(this.tmp2, 0.3);
    bot.goal.set(this.tmp2.x, this.world.heightAt(this.tmp2.x, this.tmp2.y), this.tmp2.y);
  }

  private aliveTarget(bot: Bot, t: BotTarget): boolean {
    if (!t) return false;
    if (t === 'player') return this.game.player.alive && this.game.state === 'playing';
    return t.alive && t.state === 'ground';
  }

  private targetPos(t: Bot | 'player', out: THREE.Vector3): THREE.Vector3 {
    if (t === 'player') return out.set(this.game.player.pos.x, this.game.player.pos.y + CHEST, this.game.player.pos.z);
    return out.set(t.pos.x, t.pos.y + CHEST, t.pos.z);
  }

  private think(bot: Bot, time: number): void {
    if (bot.mode === 'heal') return;
    const game = this.game;
    const storm = game.storm;
    const player = game.player;

    if (!this.aliveTarget(bot, bot.target)) bot.target = null;

    const outside = storm.isOutside(bot.pos.x, bot.pos.z);

    // Heal when safe and hurt
    if (bot.hp < 46 && bot.healCdUntil <= time && !outside && (bot.target === null || time - bot.targetLastSeen > 2.6)) {
      bot.mode = 'heal';
      bot.healUntil = time + 2.3;
      bot.chestOpening = false;
      bot.chestTarget = null;
      bot.goalUntil = 0;
      return;
    }

    // Head for the safe zone when caught in the storm
    if (outside) {
      bot.goalKind = 'storm';
      const a = this.rng.range(0, TAU);
      const rr = this.rng.next() * storm.currentRadius * 0.3;
      bot.goal.set(storm.currentCenter.x + Math.cos(a) * rr, 0, storm.currentCenter.y + Math.sin(a) * rr);
      bot.goalUntil = time + 1.6;
      bot.chestTarget = null;
      bot.chestOpening = false;
      if (bot.mode === 'loot') bot.mode = 'roam';
    }

    // ---- target scan
    const def = WEAPONS[bot.weapon.defId];
    const maxVis = def.id === 'sniper' ? 74 : def.id === 'shotgun' ? 25 : 52;
    this.eye.set(bot.pos.x, bot.pos.y + EYE, bot.pos.z);
    const cands: { t: Bot | 'player'; d: number; x: number; y: number; z: number }[] = [];
    if (player.alive && game.state === 'playing') {
      const d = Math.hypot(player.pos.x - bot.pos.x, player.pos.z - bot.pos.z);
      if (d < maxVis) cands.push({ t: 'player', d, x: player.pos.x, y: player.pos.y + CHEST, z: player.pos.z });
    }
    for (const other of this.bots) {
      if (other === bot || !other.alive || other.state !== 'ground') continue;
      const d = Math.hypot(other.pos.x - bot.pos.x, other.pos.z - bot.pos.z);
      if (d < maxVis) cands.push({ t: other, d, x: other.pos.x, y: other.pos.y + CHEST, z: other.pos.z });
    }
    cands.sort((a, b) => a.d - b.d);
    let newTarget: Bot | 'player' | null = null;
    let bestScore = 1e9;
    for (const c of cands) {
      this.aim.set(c.x, c.y, c.z);
      if (this.world.losBlocked(this.eye, this.aim)) continue;
      const score = c.d - (c.t === bot.target ? 14 : 0);
      if (score < bestScore) { bestScore = score; newTarget = c.t; }
    }
    if (newTarget) {
      if (newTarget !== bot.target) {
        bot.target = newTarget;
        bot.targetSince = time;
        bot.reactionUntil = time + clamp(0.5 - bot.skill * 0.32, 0.16, 0.4) + this.rng.range(0, 0.18);
        bot.burstEnd = 0;
        bot.nextBurstAt = 0;
        bot.nextShotAt = Math.max(bot.nextShotAt, bot.reactionUntil);
      }
      bot.targetLastSeen = time;
      this.targetPos(newTarget, bot.lastKnown);
      bot.lastKnown.y = bot.lastKnown.y - CHEST;
      bot.mode = 'fight';
    } else if (bot.target && time - bot.targetLastSeen > 3.0) {
      bot.target = null;
    }

    if (bot.target) {
      if (time >= bot.strafeUntil) {
        bot.strafeDir = this.rng.chance(0.5) ? 1 : -1;
        bot.strafeUntil = time + this.rng.range(0.8, 1.9);
      }
      // Build a quick wall when pressured
      const t = bot.target;
      if (time >= bot.buildCdUntil && bot.hp + bot.shield < 78 && this.rng.chance(0.5) && Math.hypot(bot.pos.x - storm.currentCenter.x, bot.pos.z - storm.currentCenter.y) < storm.currentRadius) {
        const tp = t === 'player' ? player.pos : t.pos;
        const built = game.botBuildWall(bot, tp.x, tp.z);
        bot.buildCdUntil = time + (built ? this.rng.range(7, 12) : 2.5);
      }
      return;
    }

    // ---- no target: loot or roam
    if (bot.mode === 'fight') bot.mode = 'roam';
    if (!outside) {
      if (!bot.hasLooted && !bot.chestTarget) {
        const c = game.loot.findBotChest(bot.pos.x, bot.pos.z, bot.id, 36, time);
        if (c) {
          bot.chestTarget = c;
          bot.chestOpening = false;
          bot.mode = 'loot';
          bot.goalKind = 'loot';
          bot.goal.set(c.x, c.y, c.z);
          bot.goalUntil = time + 13;
        }
      }
    }
    if (bot.chestTarget) {
      const c = bot.chestTarget;
      if (c.opened || time > bot.goalUntil + 8) {
        bot.chestTarget = null;
        bot.chestOpening = false;
        bot.mode = 'roam';
        bot.goalKind = 'roam';
        bot.goalUntil = 0;
      } else {
        // Resume looting after a fight instead of standing next to the chest.
        bot.mode = 'loot';
        bot.goalKind = 'loot';
        bot.goal.set(c.x, c.y, c.z);
        bot.goalUntil = Math.max(bot.goalUntil, time + 6);
        return;
      }
    }

    const pressure = storm.mode !== 'wait' || storm.timeLeft < 23;
    const outsideNext = storm.isOutsideNext(bot.pos.x, bot.pos.z, 3);
    const needNew =
      bot.goalKind === 'loot' || time >= bot.goalUntil ||
      (pressure && outsideNext && bot.goalKind !== 'storm');
    if (needNew) {
      const useNext = pressure && (outsideNext || this.rng.chance(0.55));
      this.pickRoamGoal(bot, useNext);
      bot.goalKind = useNext ? 'storm' : 'roam';
      bot.goalUntil = time + (useNext ? this.rng.range(3.0, 5.5) : this.rng.range(6, 11));
    }
    bot.mode = 'roam';
  }

  private updateGround(bot: Bot, dt: number, time: number): void {
    const game = this.game;
    const storm = game.storm;
    const player = game.player;
    const def = WEAPONS[bot.weapon.defId];

    // finish reload
    if (bot.reloading && time >= bot.reloadUntil) {
      bot.reloading = false;
      bot.weapon.mag = def.mag;
    }

    const outside = storm.isOutside(bot.pos.x, bot.pos.z);
    if (outside && (bot.chestOpening || bot.mode === 'loot')) {
      // Do not keep looting while the storm is hurting us.
      bot.chestOpening = false;
      bot.chestTarget = null;
      bot.mode = 'roam';
      bot.goalUntil = 0;
    }

    // healing state
    if (bot.mode === 'heal') {
      if (outside) {
        bot.mode = 'roam';
        bot.thinkAt = 0;
      } else if (time >= bot.healUntil) {
        bot.hp = Math.min(bot.maxHp, bot.hp + 38);
        bot.healCdUntil = time + 26;
        bot.mode = 'roam';
        bot.goalUntil = 0;
        bot.thinkAt = time;
        game.fx.burst({ x: bot.pos.x, y: bot.pos.y + 1.2, z: bot.pos.z }, {
          count: 6, colors: ['#7ee081', '#d7ffe0'], speed: [0.6, 1.6], size: [0.06, 0.12], life: [0.35, 0.6], gravity: 1.5, up: 1.2,
        });
      } else {
        // face nearest threat if any
        bot.speedNow = 0;
        bot.rig.play('interact-right', { loop: true, fade: 0.15, timeScale: 0.9 });
        bot.rig.root.position.copy(bot.pos);
        bot.rig.root.rotation.y = bot.yaw;
        bot.rig.update(dt);
        return;
      }
    }

    // opening a chest (interrupted by incoming fire)
    if (bot.chestOpening && this.aliveTarget(bot, bot.target) && time - bot.targetLastSeen < 1.5) {
      bot.chestOpening = false;
    }
    if (bot.chestTarget && bot.chestOpening) {
      const c = bot.chestTarget;
      if (c.opened) {
        bot.chestTarget = null; bot.chestOpening = false; bot.mode = 'roam'; bot.goalKind = 'roam'; bot.goalUntil = 0;
      } else if (time >= bot.chestArriveAt) {
        const ok = game.loot.openChestByBot(c);
        if (ok) {
          this.applyChestLoot(bot);
          const d = c.x - player.pos.x, dz = c.z - player.pos.z;
          const dist = Math.hypot(d, dz);
          if (dist < 34) game.audio.sfx('chest', { vol: clamp(1 - dist / 34, 0, 0.7) * 0.7 });
          game.fx.burst({ x: c.x, y: c.y + 0.9, z: c.z }, {
            count: 12, colors: ['#ffe38c', '#ffc247', '#ffffff'], speed: [1.5, 4], size: [0.06, 0.14], life: [0.35, 0.7], gravity: -6, up: 2.5,
          });
        }
        bot.hasLooted = true;
        bot.chestTarget = null;
        bot.chestOpening = false;
        bot.mode = 'roam';
        bot.goalKind = 'roam';
        bot.goalUntil = 0;
      } else {
        bot.speedNow = 0;
        bot.yaw = dampAngle(bot.yaw, Math.atan2(c.x - bot.pos.x, c.z - bot.pos.z), 8, dt);
        bot.rig.play('interact-right', { loop: true, fade: 0.12 });
        bot.rig.root.position.copy(bot.pos);
        bot.rig.root.rotation.y = bot.yaw;
        bot.rig.update(dt);
        return;
      }
    }

    if (time >= bot.thinkAt) {
      bot.thinkAt = time + this.rng.range(0.28, 0.46);
      this.think(bot, time);
    }

    // ---- movement
    let wantX = 0, wantZ = 0, wantSpeed = 0;
    let facing: number | null = null;
    const tgt = bot.target;
    const tgtAlive = this.aliveTarget(bot, tgt);

    if (outside) {
      if (time < bot.unstickUntil) {
        wantX = bot.unstickX; wantZ = bot.unstickZ; wantSpeed = 5.4;
      } else {
        const dx = storm.currentCenter.x - bot.pos.x, dz = storm.currentCenter.y - bot.pos.z;
        const d = Math.hypot(dx, dz) || 1;
        wantX = dx / d; wantZ = dz / d; wantSpeed = 7.2;
      }
    } else if (time < bot.unstickUntil) {
      wantX = bot.unstickX; wantZ = bot.unstickZ; wantSpeed = 4.6;
    } else if (tgtAlive && tgt && tgt !== undefined) {
      const tp = this.targetPos(tgt, new THREE.Vector3());
      const lost = time - bot.targetLastSeen > 1.0;
      let dx = tp.x - bot.pos.x, dz = tp.z - bot.pos.z;
      const dist = Math.hypot(dx, dz) || 1;
      facing = Math.atan2(dx, dz);
      if (lost) {
        dx = bot.lastKnown.x - bot.pos.x; dz = bot.lastKnown.z - bot.pos.z;
        const dl = Math.hypot(dx, dz) || 1;
        wantX = dx / dl; wantZ = dz / dl; wantSpeed = 5.6;
        facing = Math.atan2(dx, dz);
      } else {
        const pref = def.id === 'shotgun' ? 6.5 : def.id === 'smg' ? 10 : def.id === 'pistol' ? 14 : def.id === 'ar' ? 21 : 34;
        let radial = 0;
        if (dist > pref + 3.5) radial = 1;
        else if (dist < pref - 3) radial = -1;
        // if target too far for our weapon, close in
        if (dist > def.range * 0.85) radial = 1;
        const nx = dx / dist, nz = dz / dist;
        const px = -nz * bot.strafeDir, pz = nx * bot.strafeDir;
        wantX = nx * radial + px * 0.88;
        wantZ = nz * radial + pz * 0.88;
        const wl = Math.hypot(wantX, wantZ);
        if (wl > 1) { wantX /= wl; wantZ /= wl; }
        wantSpeed = radial < 0 ? 5.0 : 4.6;
        if (Math.hypot(wantX, wantZ) < 0.15) wantSpeed = 0;
      }
    } else if (bot.mode === 'loot' && bot.chestTarget) {
      const c = bot.chestTarget;
      const dx = c.x - bot.pos.x, dz = c.z - bot.pos.z;
      const d = Math.hypot(dx, dz);
      facing = Math.atan2(dx, dz);
      if (c.opened) {
        bot.chestTarget = null; bot.mode = 'roam'; bot.goalKind = 'roam'; bot.goalUntil = 0;
      } else if (d < 2.05) {
        bot.chestOpening = true;
        bot.chestArriveAt = time + this.rng.range(0.55, 0.9);
        wantSpeed = 0;
      } else {
        wantX = dx / d; wantZ = dz / d; wantSpeed = 5.4;
      }
    } else {
      const dx = bot.goal.x - bot.pos.x, dz = bot.goal.z - bot.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > 1.0) {
        wantX = dx / d; wantZ = dz / d;
        wantSpeed = bot.goalKind === 'storm' ? 6.2 : 5.2;
        facing = Math.atan2(dx, dz);
      } else if (bot.goalKind === 'storm' || bot.goalKind === 'roam') {
        // arrived: pause briefly, then let think pick a new point (no long idle stands)
        bot.goalUntil = Math.min(bot.goalUntil, time + (bot.goalKind === 'storm' ? 0.3 : this.rng.range(0.5, 1.8)));
      }
    }

    if (facing === null) {
      if (wantX !== 0 || wantZ !== 0) facing = Math.atan2(wantX, wantZ);
      else if (tgtAlive && tgt) {
        const tp = this.targetPos(tgt, new THREE.Vector3());
        facing = Math.atan2(tp.x - bot.pos.x, tp.z - bot.pos.z);
      } else if (bot.chestTarget) {
        facing = Math.atan2(bot.chestTarget.x - bot.pos.x, bot.chestTarget.z - bot.pos.z);
      }
    }

    const moveSpeed = wantSpeed;
    // integrate + collide
    if (moveSpeed > 0.01) {
      bot.pos.x += wantX * moveSpeed * dt;
      bot.pos.z += wantZ * moveSpeed * dt;
    }
    this.world.resolveMovement(bot.pos, 0.4, 1.75, bot.pos.y, 0.55);
    const sup = this.world.supportHeight(bot.pos.x, bot.pos.z, bot.pos.y + 0.6);
    bot.pos.y = sup;
    bot.speedNow = moveSpeed;

    // stuck detection
    if (moveSpeed > 1) {
      bot.stuckTimer -= dt;
      if (bot.stuckTimer <= 0) {
        bot.stuckTimer = 0.7;
        const moved = Math.hypot(bot.pos.x - bot.stuckPos.x, bot.pos.z - bot.stuckPos.z);
        if (moved < 0.3) {
          bot.stuckCount++;
          bot.unstickUntil = time + 0.85;
          const baseA = Math.atan2(wantZ, wantX) + (this.rng.chance(0.5) ? 1 : -1) * (Math.PI / 2 + this.rng.range(-0.35, 0.35));
          bot.unstickX = Math.cos(baseA);
          bot.unstickZ = Math.sin(baseA);
          if (bot.stuckCount >= 3) {
            bot.stuckCount = 0;
            bot.goalUntil = 0;
            // Take a longer sidestep in a random direction so corners and walls do not trap the bot.
            const escape = this.rng.range(0, TAU);
            bot.unstickX = Math.cos(escape);
            bot.unstickZ = Math.sin(escape);
            bot.unstickUntil = time + 1.4;
            if (bot.chestTarget) {
              bot.chestTarget = null;
              bot.chestOpening = false;
              bot.mode = 'roam';
              bot.goalKind = 'roam';
            }
          }
        } else if (moved > 0.55) {
          bot.stuckCount = 0;
        }
        bot.stuckPos.copy(bot.pos);
      }
    }

    if (facing !== null) bot.yaw = dampAngle(bot.yaw, facing, 9, dt);

    // animation
    let clip = 'idle';
    let ts = 1;
    if (bot.reloading) { clip = 'holding-right'; }
    else if (moveSpeed > 6.0) { clip = 'sprint'; ts = 1.05; }
    else if (moveSpeed > 0.4) { clip = 'walk'; ts = clamp(moveSpeed / 5.0, 0.8, 1.25); }
    else if (tgtAlive) { clip = 'holding-right'; }
    if (clip === 'idle') clip = tgtAlive ? 'holding-right' : 'idle';
    bot.rig.play(clip, { loop: true, timeScale: ts, fade: 0.15 });
    bot.rig.root.position.copy(bot.pos);
    bot.rig.root.rotation.y = bot.yaw;
    this.rigFace(bot, tgt, tgtAlive, dt);
    bot.rig.update(dt);

    this.updateShooting(bot, time, tgt, tgtAlive);

    // falling back to the ground if something goes wrong below the terrain
    const minY = Math.max(this.world.heightAt(bot.pos.x, bot.pos.z), -0.85);
    if (bot.pos.y < minY - 0.05) bot.pos.y = minY;
  }

  private rigFace(bot: Bot, tgt: BotTarget, tgtAlive: boolean, dt: number): void {
    if (tgtAlive && tgt) {
      const tp = this.targetPos(tgt, new THREE.Vector3());
      const want = Math.atan2(tp.x - bot.pos.x, tp.z - bot.pos.z);
      // If we are moving away while shooting, still face the target (strafing look)
      if (Math.abs(angleDelta(bot.yaw, want)) < 1.2) bot.yaw = dampAngle(bot.yaw, want, 10, dt);
    }
  }

  private applyChestLoot(bot: Bot): void {
    const nw = rollWeapon(() => this.rng.next(), true);
    const tiers = ['common', 'uncommon', 'rare', 'epic', 'legendary'];
    const curIdx = tiers.indexOf(bot.weapon.rarity);
    const newIdx = tiers.indexOf(nw.rarity);
    if (newIdx > curIdx || (newIdx === curIdx && this.rng.chance(0.5))) {
      bot.weapon = nw;
      bot.reloading = false;
      this.setWeaponModel(bot);
    }
    bot.shield = Math.min(100, bot.shield + this.rng.pick([25, 50]));
  }

  private soundVolAt(pos: THREE.Vector3): number {
    const p = this.game.player;
    if (!p.alive || this.game.state === 'ended') return 0;
    const d = Math.hypot(pos.x - p.pos.x, pos.z - p.pos.z);
    if (d > 85) return 0;
    return clamp(1 - d / 85, 0, 1) * 0.8;
  }

  private updateShooting(bot: Bot, time: number, tgt: BotTarget, tgtAlive: boolean): void {
    if (!tgtAlive || !tgt) return;
    if (bot.reloading) return;
    const def = WEAPONS[bot.weapon.defId];
    const tp = this.targetPos(tgt, new THREE.Vector3());
    const dx = tp.x - bot.pos.x, dz = tp.z - bot.pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist > def.range) return;
    if (time < bot.reactionUntil) return;
    if (time < bot.hunterGraceUntil) return;
    // Never fire at a target we cannot currently see (no shooting through walls).
    if (time - bot.targetLastSeen > 0.6) return;
    this.eye.set(bot.pos.x, bot.pos.y + 1.35, bot.pos.z);
    if (this.world.losBlocked(this.eye, tp)) return;

    if (bot.weapon.mag <= 0) {
      bot.reloading = true;
      bot.reloadUntil = time + def.reload + this.rng.range(0.15, 0.55);
      bot.burstEnd = 0;
      const vol = this.soundVolAt(bot.pos);
      if (vol > 0.02) this.game.audio.sfx('reload', { vol: vol * 0.7, rate: 0.95 });
      return;
    }

    const now = time;
    if (def.auto) {
      if (now > bot.burstEnd) {
        if (now < bot.nextBurstAt) return;
        bot.burstEnd = now + this.rng.range(0.5, 1.05);
        bot.nextBurstAt = bot.burstEnd + this.rng.range(0.5, 1.1);
      }
    }
    if (now < bot.nextShotAt) return;
    bot.nextShotAt = now + 1 / def.fireRate + (def.auto ? 0 : this.rng.range(0.22, 0.6));
    bot.weapon.mag--;
    if (bot.weapon.mag <= 0) {
      bot.reloading = true;
      bot.reloadUntil = now + def.reload + 0.15;
      bot.burstEnd = 0;
    }

    const targetIsPlayer = tgt === 'player';
    const tSpeed = targetIsPlayer ? this.game.playerSpeedXZ : (tgt as Bot).speedNow;
    const frac = clamp(dist / def.range, 0, 1);
    let base = def.id === 'smg' ? 0.43 : def.id === 'ar' ? 0.52 : def.id === 'pistol' ? 0.55 : def.id === 'shotgun' ? 0.92 : 0.58;
    let chance = base * (0.55 + bot.skill * 0.55) * (1 - 0.5 * frac);
    if (tSpeed > 4.2) chance *= 0.78;
    if (def.id === 'shotgun') chance *= clamp(1.2 - dist / 17, 0.1, 1);
    if (targetIsPlayer) chance *= 0.82;
    if (targetIsPlayer && def.id === 'sniper') chance *= 0.72;
    if (!targetIsPlayer) chance *= 0.88;
    if (targetIsPlayer && this.game.state !== 'playing') chance = 0;
    chance = clamp(chance, 0.04, 0.93);
    const hit = this.rng.chance(chance);
    const headChance = def.id === 'shotgun' ? 0 : def.id === 'sniper' ? 0.24 : 0.1;
    const head = hit && this.rng.chance(headChance);

    // Shotguns fire a full pellet spread; the old 0.62 multiplier made shotgun bots almost harmless.
    let dmg = def.damage * (def.id === 'shotgun' ? def.pellets * 0.5 : 1) * rarityOf(bot.weapon.rarity).mult;
    if (targetIsPlayer) dmg *= 0.58; else dmg *= 0.78;
    if (head) dmg *= 1.25;

    const eyeX = bot.pos.x, eyeY = bot.pos.y + 1.35, eyeZ = bot.pos.z;
    const origin = new THREE.Vector3(eyeX, eyeY, eyeZ);
    if (hit) {
      const end = new THREE.Vector3(tp.x, tp.y + (head ? 0.55 : 0) + this.rng.range(-0.15, 0.15), tp.z);
      this.game.fx.tracer(origin, end, def.tracerColor, def.id === 'sniper' ? 0.07 : 0.04, 0.065);
      if (targetIsPlayer) {
        this.game.damagePlayer(dmg, { name: bot.name, x: bot.pos.x, z: bot.pos.z }, { head, weaponName: def.name });
      } else {
        this.damageBot(tgt as Bot, dmg, bot, { head, weaponName: def.name });
      }
    } else {
      // visibly miss
      const sx = -dz / (dist || 1), sz = dx / (dist || 1);
      const off = (this.rng.chance(0.5) ? 1 : -1) * this.rng.range(0.9, 2.4);
      const end = new THREE.Vector3(tp.x + sx * off, tp.y + this.rng.range(0.3, 1.6) + off * 0.2, tp.z + sz * off);
      this.game.fx.tracer(origin, end, def.tracerColor, 0.036, 0.06);
    }
    this.game.fx.burst({ x: eyeX + dx / (dist || 1) * 0.6, y: eyeY, z: eyeZ + dz / (dist || 1) * 0.6 }, {
      count: def.id === 'shotgun' ? 4 : 2, colors: ['#ffe38c', '#ffffff'], speed: [2, 5], size: [0.05, 0.1], life: [0.06, 0.14], gravity: 0, up: 0.4,
    });
    const vol = this.soundVolAt(bot.pos);
    if (vol > 0.02) this.game.audio.sfx('shoot_' + def.sound, { vol, rate: this.rng.range(0.94, 1.06) });
  }

  // ------------------------------------------------------------------ damage & death

  /** Returns actual damage applied to hp+shield. */
  damageBot(bot: Bot, dmg: number, source: 'player' | Bot, opts: { head?: boolean; weaponName?: string } = {}): number {
    if (!bot.alive) return 0;
    const time = this.game.time;
    const before = bot.hp + bot.shield;
    let remaining = dmg;
    if (bot.shield > 0) {
      const a = Math.min(bot.shield, remaining);
      bot.shield -= a;
      remaining -= a;
    }
    if (remaining > 0) {
      bot.hp -= remaining;
    }
    const actual = before - Math.max(0, bot.hp) - bot.shield;
    bot.lastHitAt = time;
    bot.chestOpening = false;
    if (source === 'player') {
      bot.lastHitByPlayer = true;
      // react to being shot
      if (bot.alive && bot.hp > 0 && (bot.target === null || this.rng.chance(0.7))) {
        bot.target = 'player';
        bot.targetSince = time;
        bot.lastKnown.copy(this.game.player.pos);
        bot.targetLastSeen = time;
        bot.reactionUntil = time + this.rng.range(0.28, 0.55);
        bot.burstEnd = 0;
        bot.nextBurstAt = 0;
        bot.nextShotAt = Math.max(bot.nextShotAt, bot.reactionUntil);
        if (bot.mode === 'heal') { bot.mode = 'roam'; }
      }
    } else {
      if (bot.alive && bot.hp > 0 && (bot.target === null || this.rng.chance(0.55))) {
        bot.target = source;
        bot.targetSince = time;
        bot.lastKnown.copy(source.pos);
        bot.targetLastSeen = time;
        bot.reactionUntil = time + this.rng.range(0.25, 0.5);
        bot.burstEnd = 0;
        bot.nextBurstAt = 0;
        bot.nextShotAt = Math.max(bot.nextShotAt, bot.reactionUntil);
        if (bot.mode === 'heal') bot.mode = 'roam';
      }
    }
    if (bot.hp <= 0) {
      bot.hp = 0;
      this.killBot(bot, source, opts.weaponName ?? '');
    }
    return actual;
  }

  damageBotByStorm(bot: Bot, dps: number): void {
    if (!bot.alive || bot.state !== 'ground') return;
    if (!this.game.storm.isOutside(bot.pos.x, bot.pos.z)) return;
    bot.hp -= dps;
    bot.lastHitAt = this.game.time;
    if (bot.hp <= 0) {
      bot.hp = 0;
      this.killBot(bot, 'storm', 'Storm');
    }
  }

  private killBot(bot: Bot, killer: 'player' | Bot | 'storm', weaponName: string): void {
    if (!bot.alive) return;
    bot.alive = false;
    bot.state = 'dead';
    bot.deathAt = this.game.time;
    bot.target = null;
    bot.chestOpening = false;
    bot.chestTarget = null;
    bot.glider.visible = false;
    bot.rig.play('die', { loop: false, clamp: true, force: true, fade: 0.08 });
    bot.rig.update(0.01);

    const game = this.game;
    const pos = { x: bot.pos.x, y: bot.pos.y + 0.9, z: bot.pos.z };
    game.fx.burst(pos, {
      count: 22, colors: ['#5fe7ff', '#ffd23f', '#ffffff', '#ff8a3d'],
      speed: [2.5, 7.5], size: [0.08, 0.2], life: [0.45, 0.95], gravity: -9, up: 3.2,
    });
    game.fx.burst({ x: bot.pos.x, y: bot.pos.y + 0.1, z: bot.pos.z }, {
      count: 10, colors: ['#d8cbb0', '#efe4ca'], speed: [1, 3.2], size: [0.08, 0.18], life: [0.35, 0.7], gravity: -3, up: 1.2,
    });

    // Loot drops
    const def = WEAPONS[bot.weapon.defId];
    const drops: LootItem[] = [
      { kind: 'weapon', weapon: { ...bot.weapon } },
      { kind: 'ammo', ammo: def.ammo, amount: AMMO_INFO[def.ammo].pickup },
      { kind: 'mats', material: 'wood', amount: 30 },
    ];
    if (this.rng.chance(0.5)) drops.push({ kind: 'heal', item: this.rng.chance(0.5) ? 'shieldCell' : 'medkit', amount: 1 });
    drops.forEach((item, i) => {
      const a = (i / drops.length) * TAU + this.rng.range(0, 1);
      const sp = this.rng.range(1.6, 2.8);
      game.loot.dropItem(item, bot.pos.x, bot.pos.y, bot.pos.z, { vx: Math.cos(a) * sp, vz: Math.sin(a) * sp, vy: this.rng.range(5.2, 6.8) });
    });

    let remaining = 0;
    for (const b of this.bots) if (b.alive) remaining++;
    if (killer === 'player') {
      game.stats.eliminations++;
      game.hud.addKillFeed(`<b class="kf-you">YOU</b> eliminated <span>${bot.name}</span>`, 'player');
      game.hud.showElimBanner(bot.name, remaining);
      const dist = Math.hypot(bot.pos.x - game.player.pos.x, bot.pos.z - game.player.pos.z);
      game.audio.sfx('kill', { vol: clamp(1 - dist / 90, 0.25, 1) });
      game.stats.kills = game.stats.eliminations;
    } else if (killer === 'storm') {
      game.hud.addKillFeed(`<b>${bot.name}</b> was lost to the storm`, 'storm');
    } else {
      killer.kills++;
      game.hud.addKillFeed(`<b>${killer.name}</b> eliminated <span>${bot.name}</span>`, 'other');
      const dist = Math.hypot(bot.pos.x - game.player.pos.x, bot.pos.z - game.player.pos.z);
      if (dist < 40) game.audio.sfx('eliminated', { vol: clamp(1 - dist / 40, 0, 0.35) });
    }
    void weaponName;
    game.onBotKilled(this.aliveCount(), killer === 'player');
  }

  /** Player ray vs bot cylinders. Returns nearest hit. */
  raycastBots(origin: THREE.Vector3, dir: THREE.Vector3, far: number): { bot: Bot; distance: number; headshot: boolean } | null {
    let best: { bot: Bot; distance: number; headshot: boolean } | null = null;
    const a = dir.x * dir.x + dir.z * dir.z;
    if (a < 1e-8) return null;
    const R = 0.46;
    for (const bot of this.bots) {
      if (!bot.alive || bot.state !== 'ground') continue;
      const ox = origin.x - bot.pos.x, oz = origin.z - bot.pos.z;
      const b = 2 * (ox * dir.x + oz * dir.z);
      const c = ox * ox + oz * oz - R * R;
      const disc = b * b - 4 * a * c;
      if (disc < 0) continue;
      const sq = Math.sqrt(disc);
      let t = (-b - sq) / (2 * a);
      if (t < 0.05) t = (-b + sq) / (2 * a);
      if (t < 0.05 || t > far) continue;
      if (best && t >= best.distance) continue;
      const hy = origin.y + dir.y * t;
      const base = bot.pos.y;
      if (hy < base - 0.08 || hy > base + 1.92) continue;
      best = { bot, distance: t, headshot: hy > base + 1.42 };
    }
    return best;
  }

  dispose(): void {
    for (const bot of this.bots) {
      bot.rig.dispose();
      if (bot.gunModel) bot.gunHolder.remove(bot.gunModel);
      bot.glider.removeFromParent();
    }
    this.bots = [];
  }
}
