import * as THREE from 'three';
import { createWeaponModel } from './assets';
import {
  AMMO_INFO, MATERIAL_INFO, POND, RARITIES, WEAPONS, rarityOf, type AmmoType, type MaterialType, type WeaponId,
} from './config';
import { RNG, TAU, clamp, weightedPick } from './utils';
import type { LootSpot, World } from './world';
import type { Game } from './game';

export interface WeaponInstance {
  defId: WeaponId;
  rarity: string;
  mag: number;
}

export type LootItem =
  | { kind: 'weapon'; weapon: WeaponInstance }
  | { kind: 'ammo'; ammo: AmmoType; amount: number }
  | { kind: 'heal'; item: 'shieldCell' | 'medkit'; amount: number }
  | { kind: 'mats'; material: MaterialType; amount: number };

export interface Pickup {
  id: number;
  item: LootItem;
  group: THREE.Group;
  content: THREE.Group;
  beam: THREE.Mesh;
  beamMat: THREE.MeshBasicMaterial;
  ringMat: THREE.MeshBasicMaterial;
  x: number; y: number; z: number;
  yRef: number;
  h: number;
  vx: number; vy: number; vz: number;
  settled: boolean;
  age: number;
  phase: number;
  picked: boolean;
  radius: number;
  poll?: () => void;
}

export interface Chest {
  id: number;
  x: number; y: number; z: number;
  group: THREE.Group;
  lid: THREE.Group;
  beam: THREE.Mesh;
  beamMat: THREE.MeshBasicMaterial;
  ringMat: THREE.MeshBasicMaterial;
  glow: THREE.Mesh;
  opened: boolean;
  openT: number;
  phase: number;
  spot: LootSpot;
}

export type InteractInfo =
  | { kind: 'chest'; chest: Chest; dist: number }
  | { kind: 'weapon'; pickup: Pickup; weapon: WeaponInstance; dist: number };

interface PickupOpts {
  vx?: number; vy?: number; vz?: number;
  settled?: boolean;
  age?: number;
}

const AMMO_TYPES: AmmoType[] = ['light', 'medium', 'shells', 'heavy'];
const MAT_TYPES: MaterialType[] = ['wood', 'brick', 'metal'];

export function rollRarity(rng: () => number, chest = false) {
  const items = RARITIES.filter((r) => (chest ? r.weightChest : r.weightFloor) > 0);
  return weightedPick(items, (r) => (chest ? r.weightChest : r.weightFloor), rng);
}

export function rollWeapon(rng: () => number, chest = false): WeaponInstance {
  const defs = Object.values(WEAPONS);
  const def = weightedPick(defs, (d) => d.weight, rng);
  const rarity = rollRarity(rng, chest);
  return { defId: def.id, rarity: rarity.id, mag: def.mag };
}

export class LootManager {
  pickups: Pickup[] = [];
  chests: Chest[] = [];
  private game: Game;
  private world: World;
  private pack: Game['pack'];
  private rng: RNG;
  private scene: THREE.Scene;
  private nextId = 1;
  private matCache = new Map<string, THREE.MeshStandardMaterial>();
  private matDark: THREE.MeshStandardMaterial;
  private matLight: THREE.MeshStandardMaterial;
  private matWhite: THREE.MeshStandardMaterial;
  private chestWood: THREE.MeshStandardMaterial;
  private chestGold: THREE.MeshStandardMaterial;
  private chestDark: THREE.MeshStandardMaterial;
  private chestGlowMat: THREE.MeshBasicMaterial;
  private reservations = new Map<number, { botId: number; until: number }>();
  private tmpVec = new THREE.Vector3();

  constructor(game: Game) {
    this.game = game;
    this.world = game.world;
    this.pack = game.pack;
    this.scene = this.world.scene;
    this.rng = new RNG((Math.random() * 0xffffffff) >>> 0);
    this.matDark = new THREE.MeshStandardMaterial({ color: 0x2b3850, roughness: 0.55, metalness: 0.35 });
    this.matLight = new THREE.MeshStandardMaterial({ color: 0xaebfd0, roughness: 0.45, metalness: 0.5 });
    this.matWhite = new THREE.MeshStandardMaterial({ color: 0xf5f1e8, roughness: 0.6 });
    this.chestWood = new THREE.MeshStandardMaterial({ color: 0x9c5a34, roughness: 0.6, metalness: 0.15 });
    this.chestGold = new THREE.MeshStandardMaterial({ color: 0xffc247, roughness: 0.3, metalness: 0.75, emissive: 0x4a2d00, emissiveIntensity: 0.6 });
    this.chestDark = new THREE.MeshStandardMaterial({ color: 0x33405c, roughness: 0.5, metalness: 0.5 });
    this.chestGlowMat = new THREE.MeshBasicMaterial({ color: 0xffe38c, toneMapped: false });
    this.spawnChests();
    this.spawnFloorLoot();
  }

  private colorMat(color: string, emissive = 0.15): THREE.MeshStandardMaterial {
    const key = `${color}:${emissive}`;
    let m = this.matCache.get(key);
    if (!m) {
      m = new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.25, emissive: color, emissiveIntensity: emissive });
      this.matCache.set(key, m);
    }
    return m;
  }

  // ------------------------------------------------------------------ chests

  private spawnChests(): void {
    const spots = this.world.lootSpots;
    const ordered = this.rng.shuffle([...spots]);
    let count = 0;
    for (const spot of ordered) {
      if (count >= 46) break;
      const isChest = spot.indoor || (spot.botOk && this.rng.chance(0.42));
      if (!isChest) continue;
      if (this.tryCreateChest(spot)) count++;
    }
    // Guarantee at least three chests in each POI.
    for (const p of this.world.pois) {
      let n = this.chests.filter((ch) => Math.hypot(ch.x - p.x, ch.z - p.z) < p.radius * 1.1).length;
      if (n >= 3) continue;
      const cands = ordered.filter((s) => s.poiId === p.id && s.botOk && !s.indoor);
      for (const s of cands) {
        if (n >= 3) break;
        if (this.tryCreateChest(s)) n++;
      }
    }
  }

  /** Places a chest at a loot spot, nudged out of walls and away from water. Returns null if the spot is unusable. */
  private tryCreateChest(spot: LootSpot): Chest | null {
    let x = spot.x, z = spot.z;
    let y = spot.indoor ? spot.y : this.world.supportHeight(x, z, spot.y + 2.5);
    if (!Number.isFinite(y)) y = this.world.heightAt(x, z);
    // Push the chest out of nearby walls and props so it never sits inside geometry.
    const probe = this.tmpVec.set(x, y, z);
    this.world.resolveMovement(probe, 0.8, 1.1, y, 0.25);
    const moved = Math.hypot(probe.x - x, probe.z - z);
    if (moved > 1.6) return null;
    if (moved > 0.04) {
      x = probe.x; z = probe.z;
      if (!spot.indoor) {
        y = this.world.supportHeight(x, z, spot.y + 2.5);
        if (!Number.isFinite(y)) y = this.world.heightAt(x, z);
      }
    }
    if (Math.hypot(x, z) > 222) return null;
    if (y < 0.35 || this.world.heightAt(x, z) < 0.25) return null;
    if (Math.hypot(x - POND.x, z - POND.z) < POND.radius * 0.8) return null;
    if (this.chests.some((ch) => Math.hypot(ch.x - x, ch.z - z) < 1.9)) return null;
    return this.createChest(x, y, z, spot);
  }

  private createChest(x: number, y: number, z: number, spot: LootSpot): Chest {
    const group = new THREE.Group();
    group.position.set(x, y, z);
    group.rotation.y = this.rng.range(-0.35, 0.35);
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, px: number, py: number, pz: number, parent: THREE.Object3D = group): THREE.Mesh => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(px, py, pz);
      m.castShadow = true;
      m.receiveShadow = true;
      parent.add(m);
      return m;
    };
    // base
    add(new THREE.BoxGeometry(1.5, 0.66, 0.95), this.chestWood, 0, 0.4, 0);
    add(new THREE.BoxGeometry(1.6, 0.12, 1.04), this.chestDark, 0, 0.1, 0);
    add(new THREE.BoxGeometry(1.6, 0.12, 1.04), this.chestGold, 0, 0.69, 0);
    for (const sx of [-0.45, 0.45]) add(new THREE.BoxGeometry(0.16, 0.66, 1.0), this.chestGold, sx, 0.41, 0);
    for (const sx of [-0.72, 0.72]) for (const sz of [-0.44, 0.44]) add(new THREE.BoxGeometry(0.14, 0.7, 0.14), this.chestDark, sx, 0.39, sz);
    // inner glow
    const glow = add(new THREE.BoxGeometry(1.34, 0.08, 0.8), this.chestGlowMat, 0, 0.72, 0);
    // lid hinged at the back edge
    const lid = new THREE.Group();
    lid.position.set(0, 0.74, -0.49);
    group.add(lid);
    add(new THREE.BoxGeometry(1.56, 0.34, 1.0), this.chestWood, 0, 0.16, 0.5, lid);
    add(new THREE.BoxGeometry(1.62, 0.1, 1.06), this.chestDark, 0, 0.35, 0.5, lid);
    for (const sx of [-0.45, 0.45]) add(new THREE.BoxGeometry(0.16, 0.36, 1.03), this.chestGold, sx, 0.17, 0.5, lid);
    add(new THREE.BoxGeometry(0.28, 0.26, 0.08), this.chestGold, 0, 0.17, 1.02, lid);
    // beam + halo
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xffc94a, transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    });
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.62, 5.6, 10, 1, true), beamMat);
    beam.position.y = 3.2;
    beam.renderOrder = 2;
    group.add(beam);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffc94a, transparent: true, opacity: 0.38, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.98, 1.28, 26), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.05;
    group.add(ring);
    this.scene.add(group);
    const chest: Chest = {
      id: this.nextId++, x, y, z, group, lid, beam, beamMat, ringMat, glow,
      opened: false, openT: 0, phase: this.rng.range(0, TAU), spot,
    };
    // glow mesh should stay inside the base when closed
    glow.visible = true;
    this.chests.push(chest);
    return chest;
  }

  private spawnChestLoot(chest: Chest): void {
    const rng = () => this.rng.next();
    const items: LootItem[] = [];
    const weapon = rollWeapon(rng, true);
    items.push({ kind: 'weapon', weapon });
    const def = WEAPONS[weapon.defId];
    items.push({ kind: 'ammo', ammo: def.ammo, amount: AMMO_INFO[def.ammo].pickup });
    // Half of the time the bonus ammo matches the weapon so the new gun is usable right away.
    const other = this.rng.chance(0.55) ? def.ammo : this.rng.pick(AMMO_TYPES);
    items.push({ kind: 'ammo', ammo: other, amount: AMMO_INFO[other].pickup });
    items.push({ kind: 'heal', item: this.rng.chance(0.58) ? 'shieldCell' : 'medkit', amount: 1 });
    if (this.rng.chance(0.55)) items.push({ kind: 'heal', item: 'shieldCell', amount: 1 });
    else {
      const matRoll = this.rng.next();
      if (matRoll < 0.55) items.push({ kind: 'mats', material: 'wood', amount: 30 });
      else if (matRoll < 0.8) items.push({ kind: 'mats', material: 'brick', amount: 20 });
      else items.push({ kind: 'mats', material: 'metal', amount: 15 });
    }
    const n = items.length;
    for (let i = 0; i < n; i++) {
      const ang = (i / n) * TAU + this.rng.range(-0.3, 0.3);
      const speed = this.rng.range(1.15, 1.9);
      this.dropItem(items[i], chest.x + Math.cos(ang) * 0.3, chest.y, chest.z + Math.sin(ang) * 0.3, {
        vx: Math.cos(ang) * speed, vz: Math.sin(ang) * speed, vy: this.rng.range(5.2, 6.6),
      });
    }
  }

  /** Open a chest. When spawnLoot is true, loot pops out for players. */
  openChest(chest: Chest, spawnLoot: boolean): boolean {
    if (chest.opened) return false;
    chest.opened = true;
    chest.openT = 0;
    chest.beam.visible = false;
    chest.ringMat.opacity = 0;
    chest.group.children.forEach((c) => {
      if ((c as THREE.Mesh).material === chest.ringMat) c.visible = false;
    });
    this.reservations.delete(chest.id);
    if (spawnLoot) this.spawnChestLoot(chest);
    return true;
  }

  openChestByBot(chest: Chest): boolean {
    return this.openChest(chest, false);
  }

  findBotChest(x: number, z: number, botId: number, maxDist: number, time: number): Chest | null {
    let best: Chest | null = null;
    let bestD = maxDist;
    for (const c of this.chests) {
      if (c.opened || !c.spot.botOk) continue;
      const res = this.reservations.get(c.id);
      if (res && res.botId !== botId && res.until > time) continue;
      const d = Math.hypot(c.x - x, c.z - z);
      if (d < bestD) { best = c; bestD = d; }
    }
    if (best) this.reservations.set(best.id, { botId, until: time + 14 });
    return best;
  }

  // ------------------------------------------------------------------ floor loot

  private spawnFloorLoot(): void {
    const items: LootItem[] = [];
    for (let i = 0; i < 28; i++) items.push({ kind: 'weapon', weapon: rollWeapon(() => this.rng.next(), false) });
    for (let i = 0; i < 24; i++) {
      const ammo = this.rng.pick(AMMO_TYPES);
      items.push({ kind: 'ammo', ammo, amount: AMMO_INFO[ammo].pickup });
    }
    for (let i = 0; i < 14; i++) items.push({ kind: 'heal', item: this.rng.chance(0.55) ? 'shieldCell' : 'medkit', amount: 1 });
    for (let i = 0; i < 12; i++) items.push({ kind: 'mats', material: this.rng.pick(MAT_TYPES), amount: 25 });
    this.rng.shuffle(items);

    const outdoorSpots = this.world.lootSpots.filter((s) => !s.indoor && s.botOk);
    const all: Pickup[] = [];
    for (const item of items) {
      let done = false;
      for (let attempt = 0; attempt < 80 && !done; attempt++) {
        let x: number, z: number;
        const useSpot = outdoorSpots.length > 0 && this.rng.chance(0.36);
        if (useSpot) {
          const s = this.rng.pick(outdoorSpots);
          x = s.x + this.rng.range(-2.2, 2.2);
          z = s.z + this.rng.range(-2.2, 2.2);
        } else {
          const poi = weightedPick(this.world.pois, (p) => p.botWeight, () => this.rng.next());
          const ang = this.rng.range(0, TAU);
          const rad = this.rng.range(poi.radius * 0.22, poi.radius * 0.98);
          x = poi.x + Math.cos(ang) * rad;
          z = poi.z + Math.sin(ang) * rad;
        }
        if (Math.hypot(x, z) > 205) continue;
        const h = this.world.heightAt(x, z);
        if (h < 0.7) continue;
        const pondD = Math.hypot(x - POND.x, z - POND.z);
        if (pondD < POND.radius * 0.72) continue;
        let blocked = false;
        for (const e of this.world.exclusions) {
          if (Math.hypot(x - e.x, z - e.z) < e.r * 0.72) { blocked = true; break; }
        }
        if (blocked) continue;
        for (const c of this.chests) if (Math.hypot(x - c.x, z - c.z) < 2.0) { blocked = true; break; }
        if (blocked) continue;
        for (const p of all) if (Math.hypot(x - p.x, z - p.z) < 1.7) { blocked = true; break; }
        if (blocked) continue;
        const y = this.world.supportHeight(x, z, h + 0.6);
        if (y < 0.35) continue;
        // Reject spots that overlap walls or props.
        const probe = this.tmpVec.set(x, y, z);
        this.world.resolveMovement(probe, 0.45, 0.8, y, 0.3);
        if (Math.hypot(probe.x - x, probe.z - z) > 0.3) continue;
        const p = this.addPickup(item, x, y, z, { settled: true, age: 0.2 });
        all.push(p);
        done = true;
      }
    }
  }

  // ------------------------------------------------------------------ pickups

  private buildPickupVisual(item: LootItem): { content: THREE.Group; color: string } {
    const content = new THREE.Group();
    let color = '#ffffff';
    if (item.kind === 'weapon') {
      const def = WEAPONS[item.weapon.defId];
      const rar = rarityOf(item.weapon.rarity);
      color = rar.color;
      // createWeaponModel already applies a 1.55x display scale, so keep the pickup multiplier small.
      const wm = createWeaponModel(this.pack, def.model, def.holdScale * 1.05);
      wm.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = false; m.userData.shared = true; } });
      wm.group.rotation.set(0, 0.6, 0);
      content.add(wm.group);
      const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.06, 16), this.colorMat(rar.color, 0.25));
      plate.position.y = -0.32;
      content.add(plate);
    } else if (item.kind === 'ammo') {
      color = AMMO_INFO[item.ammo].color;
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.36, 0.38), this.matDark);
      box.castShadow = true;
      content.add(box);
      const lid = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.12, 0.42), this.colorMat(color, 0.2));
      lid.position.y = 0.17;
      content.add(lid);
      for (const sx of [-0.15, 0.15]) {
        const bullet = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.24, 6), this.colorMat('#ffd47a', 0.2));
        bullet.position.set(sx, 0.36, 0);
        content.add(bullet);
      }
    } else if (item.kind === 'heal') {
      if (item.item === 'shieldCell') {
        color = '#4fd8ff';
        const body = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.44, 8), this.colorMat('#4fd8ff', 0.55));
        body.castShadow = true;
        content.add(body);
        for (const sy of [-0.24, 0.24]) {
          const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.1, 8), this.matLight);
          cap.position.y = sy;
          content.add(cap);
        }
        const bolt = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.26, 0.08), this.matWhite);
        bolt.position.set(0, 0, 0.13);
        bolt.rotation.z = 0.4;
        content.add(bolt);
      } else {
        color = '#7ee081';
        const box = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.32, 0.3), this.matWhite);
        box.castShadow = true;
        content.add(box);
        const c1 = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.09, 0.34), this.colorMat('#35c96a', 0.25));
        const c2 = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.26, 0.34), this.colorMat('#35c96a', 0.25));
        content.add(c1, c2);
        const handle = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.06, 0.08), this.matDark);
        handle.position.y = 0.21;
        content.add(handle);
      }
    } else {
      color = MATERIAL_INFO[item.material].color;
      if (item.material === 'wood') {
        const mat = this.colorMat('#b98556', 0.05);
        for (const [sx, sy, sz, rz] of [[-0.12, -0.1, 0.05, 0.2], [0.12, -0.08, -0.05, -0.15], [0, 0.14, 0, 0.05]]) {
          const log = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.56, 8), mat);
          log.rotation.z = Math.PI / 2 + rz;
          log.position.set(sx, sy, sz);
          content.add(log);
        }
      } else if (item.material === 'brick') {
        const mat = this.colorMat('#d97963', 0.08);
        for (const [sx, sy, rz] of [[-0.13, -0.1, 0.08], [0.14, -0.1, -0.06], [0, 0.12, 0.03]]) {
          const brick = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.19, 0.24), mat);
          brick.rotation.z = rz;
          brick.position.set(sx, sy, 0);
          content.add(brick);
        }
      } else {
        const mat = this.colorMat('#a9bccf', 0.12);
        for (const [sy, rz] of [[-0.09, 0.0], [0.11, 0.06]]) {
          const ingot = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.16, 0.28), mat);
          ingot.rotation.z = rz;
          ingot.position.set(0, sy, 0);
          content.add(ingot);
        }
      }
    }
    content.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.receiveShadow = false; });
    return { content, color };
  }

  private addPickup(item: LootItem, x: number, y: number, z: number, opts: PickupOpts = {}): Pickup {
    const root = new THREE.Group();
    root.position.set(x, y, z);
    const { content, color } = this.buildPickupVisual(item);
    root.add(content);
    const beamMat = new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.15, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    });
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.38, 4.2, 8, 1, true), beamMat);
    beam.position.y = 2.1;
    beam.renderOrder = 2;
    root.add(beam);
    const ringMat = new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.42, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.75, 20), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.035;
    root.add(ring);
    const settled = opts.settled ?? false;
    content.position.y = settled ? 0.62 : 1.0;
    this.scene.add(root);
    const p: Pickup = {
      id: this.nextId++,
      item, group: root, content, beam, beamMat, ringMat,
      x, y, z, yRef: y,
      h: settled ? 0.62 : 1.0,
      vx: opts.vx ?? 0, vy: opts.vy ?? 0, vz: opts.vz ?? 0,
      settled, age: opts.age ?? 0, phase: this.rng.range(0, TAU),
      picked: false, radius: 0.4,
    };
    this.pickups.push(p);
    return p;
  }

  /** Spawn a loose item; it pops and settles on the ground/platform below. */
  dropItem(item: LootItem, x: number, y: number, z: number, opts: PickupOpts = {}): Pickup {
    return this.addPickup(item, x, y, z, opts);
  }

  removePickup(p: Pickup): void {
    if (p.picked) return;
    p.picked = true;
    this.scene.remove(p.group);
    p.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      // Weapon model meshes share geometry and materials with the loaded GLB pack.
      if (!m.userData.shared) m.geometry.dispose();
      const mat = m.material as THREE.Material;
      if (mat === p.beamMat || mat === p.ringMat) mat.dispose();
    });
  }

  private disposeChest(c: Chest): void {
    this.scene.remove(c.group);
    c.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.geometry.dispose();
      const mat = m.material as THREE.Material;
      if (mat === c.beamMat || mat === c.ringMat) mat.dispose();
    });
  }

  // ------------------------------------------------------------------ interaction

  getInteractInfo(): InteractInfo | null {
    const pl = this.game.player;
    if (!pl.alive) return null;
    let best: InteractInfo | null = null;
    let bestScore = 1e9;
    for (const c of this.chests) {
      if (c.opened) continue;
      const dx = pl.pos.x - c.x, dz = pl.pos.z - c.z;
      const d = Math.hypot(dx, dz);
      if (d > 2.9 || Math.abs(pl.pos.y - c.y) > 2.2) continue;
      const score = d - 0.35;
      if (score < bestScore) { bestScore = score; best = { kind: 'chest', chest: c, dist: d }; }
    }
    for (const p of this.pickups) {
      if (p.picked || p.item.kind !== 'weapon' || p.age < 0.5) continue;
      if (p.h > 1.9) continue;
      const dx = pl.pos.x - p.x, dz = pl.pos.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d > 3.0 || Math.abs(pl.pos.y - p.y) > 2.5) continue;
      if (d < bestScore) { bestScore = d; best = { kind: 'weapon', pickup: p, weapon: p.item.weapon, dist: d }; }
    }
    return best;
  }

  update(dt: number, time: number): void {
    const player = this.game.player;
    // Chests
    for (const c of this.chests) {
      if (!c.opened) {
        const pulse = 0.5 + 0.5 * Math.sin(time * 3 + c.phase);
        c.beamMat.opacity = 0.11 + pulse * 0.09;
        c.beam.scale.set(1 + pulse * 0.08, 1, 1 + pulse * 0.08);
        c.ringMat.opacity = 0.25 + pulse * 0.22;
      } else if (c.openT < 1) {
        c.openT = Math.min(1, c.openT + dt / 0.34);
        const e = 1 - Math.pow(1 - c.openT, 3);
        c.lid.rotation.x = -1.92 * e;
      }
    }
    // Pickups
    for (const p of this.pickups) {
      if (p.picked) continue;
      p.age += dt;
      if (!p.settled) {
        p.x += p.vx * dt;
        p.z += p.vz * dt;
        p.h += p.vy * dt;
        p.vy -= 23 * dt;
        if (p.h <= 0.62 && p.vy < 0) {
          p.h = 0.62;
          p.settled = true;
          p.vx = p.vy = p.vz = 0;
          p.y = this.world.supportHeight(p.x, p.z, p.yRef + 0.9);
          // Nudge items out of walls and props so they never rest inside geometry.
          const probe = this.tmpVec.set(p.x, p.y, p.z);
          this.world.resolveMovement(probe, 0.35, 0.6, p.y, 0.3);
          if (Math.hypot(probe.x - p.x, probe.z - p.z) > 0.04) {
            const ny = this.world.supportHeight(probe.x, probe.z, p.y + 1.2);
            if (ny > 0.3) { p.x = probe.x; p.z = probe.z; p.y = ny; }
          }
          p.yRef = p.y;
          // Remove items that land in deep water or off the island.
          if (p.y < 0.3 || Math.hypot(p.x, p.z) > 225 || this.world.heightAt(p.x, p.z) < 0.2) {
            this.removePickup(p);
            continue;
          }
        }
      }
      const bob = p.settled ? Math.sin(time * 2.2 + p.phase) * 0.07 : 0;
      p.content.position.y = p.h + bob;
      p.content.rotation.y += dt * 0.85;
      p.group.position.set(p.x, p.y, p.z);
      p.beamMat.opacity = 0.11 + 0.05 * Math.sin(time * 2.6 + p.phase);
      p.ringMat.opacity = 0.3 + 0.14 * Math.sin(time * 2.6 + p.phase);
      const pop = clamp(p.age / 0.2, 0.15, 1);
      p.content.scale.setScalar(pop);

      // Auto-pickup ammo / heals / materials
      if (p.item.kind !== 'weapon' && p.age > 0.55 && player.alive && this.game.state === 'playing') {
        const d = Math.hypot(player.pos.x - p.x, player.pos.z - p.z);
        if (d < 1.75 && Math.abs(player.pos.y - p.y) < 2.3) {
          if (this.game.collectAuto(p.item)) this.removePickup(p);
        }
      }
    }
  }

  dispose(): void {
    for (const p of this.pickups) this.removePickup(p);
    for (const c of this.chests) this.disposeChest(c);
    this.pickups = [];
    this.chests = [];
    this.reservations.clear();
    for (const m of this.matCache.values()) m.dispose();
    this.matCache.clear();
    this.matDark.dispose();
    this.matLight.dispose();
    this.matWhite.dispose();
    this.chestWood.dispose();
    this.chestGold.dispose();
    this.chestDark.dispose();
    this.chestGlowMat.dispose();
  }
}

