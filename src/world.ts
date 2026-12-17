import * as THREE from 'three';
import type { AssetPack } from './assets';
import {
  MAP_HALF, MINIMAP_HALF, POIS, POND, STORM_START_RADIUS, type MaterialType, type PoiDef,
} from './config';
import { RNG, TAU, clamp, dist2D, distToSegment, fbm, lerp, smoothstep, vnoise } from './utils';
import { buildStructures } from './structures';

export interface Frame {
  x: number;
  z: number;
  y: number;
  rot: number;
  angle: number;
  cos: number;
  sin: number;
}

export interface BoxCol {
  kind: 'box';
  minX: number; maxX: number; minZ: number; maxZ: number; minY: number; maxY: number;
  active: boolean;
}

export interface CircleCol {
  kind: 'circle';
  x: number; z: number; r: number; minY: number; maxY: number;
  active: boolean;
}

export type StaticCol = BoxCol | CircleCol;

export interface Surface {
  minX: number; maxX: number; minZ: number; maxZ: number; y: number;
}

export interface RampSurf {
  cx: number; cz: number; dirX: number; dirZ: number;
  length: number; width: number; baseY: number; rise: number;
}

export interface LootSpot {
  x: number; y: number; z: number;
  indoor: boolean;
  botOk: boolean;
  poiId: string;
}

export interface Harvestable {
  id: number;
  kind: 'tree' | 'rock' | 'car';
  label: string;
  material: MaterialType;
  hp: number;
  maxHp: number;
  x: number; y: number; z: number;
  radius: number;
  height: number;
  active: boolean;
  yieldPerHit: number;
  yielded: number;
  col?: StaticCol;
  instanceRefs?: { mesh: THREE.InstancedMesh; index: number; orig: THREE.Matrix4 }[];
  group?: THREE.Group;
  hitMeshes?: THREE.Object3D[];
  platform?: Surface;
}

export interface WorldHit {
  distance: number;
  point: THREE.Vector3;
  kind: 'terrain' | 'static' | 'harvest' | 'build';
  object?: THREE.Object3D | null;
  instanceId?: number;
  harvestId?: number;
  buildId?: string;
}

interface Placement {
  x: number; y: number; z: number;
  scale: number;
  scaleY?: number;
  rotY: number;
}

interface Cloud {
  group: THREE.Group;
  speed: number;
  baseX: number;
  z: number;
  y: number;
}

interface PathSeg { ax: number; az: number; bx: number; bz: number }

const CELL = 16;
const ZERO_MATRIX = new THREE.Matrix4().compose(
  new THREE.Vector3(0, -200, 0),
  new THREE.Quaternion(),
  new THREE.Vector3(0.0001, 0.0001, 0.0001),
);

export function cellKey(cx: number, cz: number): number {
  return (cx + 600) * 4096 + (cz + 600);
}

export function rampHeightAt(r: RampSurf, x: number, z: number): number | null {
  const dx = x - r.cx;
  const dz = z - r.cz;
  const along = dx * r.dirX + dz * r.dirZ + r.length / 2;
  if (along < -0.02 || along > r.length + 0.02) return null;
  const lat = -dx * r.dirZ + dz * r.dirX;
  if (Math.abs(lat) > r.width / 2 + 0.05) return null;
  const t = clamp(along / r.length, 0, 1);
  return r.baseY + t * r.rise;
}

export class World {
  scene: THREE.Scene;
  assets: AssetPack;
  rng: RNG;
  pois: PoiDef[] = POIS;
  paths: PathSeg[] = [];

  // Static collision
  grid = new Map<number, StaticCol[]>();
  circleCols: CircleCol[] = [];
  platforms: Surface[] = [];
  ramps: RampSurf[] = [];

  // Dynamic build collision (owned by BuildManager, read by collisions + raycasts)
  buildBoxes: BoxCol[] = [];
  buildPlatforms: Surface[] = [];
  buildRamps: RampSurf[] = [];
  dynRaycast: THREE.Object3D[] = [];

  raycastTargets: THREE.Object3D[] = [];
  /** Non-harvest raycast targets (buildings, props, signs). Kept in sync by addRaycastTarget. */
  private solidTargets: THREE.Object3D[] = [];
  lootSpots: LootSpot[] = [];
  exclusions: { x: number; z: number; r: number }[] = [];

  harvestables: Harvestable[] = [];
  private harvestById = new Map<number, Harvestable>();
  private nextHarvestId = 1;

  // Environment
  sun!: THREE.DirectionalLight;
  sunOffset = new THREE.Vector3(62, 98, 46);
  private waterMat!: THREE.ShaderMaterial;
  private skyMat!: THREE.ShaderMaterial;
  private clouds: Cloud[] = [];
  private windmillBlades: { group: THREE.Object3D; speed: number }[] = [];
  private raycaster = new THREE.Raycaster();

  mapCanvas: HTMLCanvasElement;

  private tmpV1 = new THREE.Vector3();
  private tmpV2 = new THREE.Vector3();
  private tmpV3 = new THREE.Vector3();

  constructor(scene: THREE.Scene, pack: AssetPack, seed = 20261216) {
    this.scene = scene;
    this.assets = pack;
    this.rng = new RNG(seed);
    this.paths = this.buildPaths();
    this.setupEnvironment();
    this.buildTerrain();
    buildStructures(this, pack);
    this.scatterNature();
    this.mapCanvas = this.bakeMinimap();
    scene.updateMatrixWorld(true);
  }

  // ------------------------------------------------------------------ frames / helpers

  frame(x: number, z: number, rot: number, y?: number): Frame {
    const r = ((rot % 4) + 4) % 4;
    const angle = r * (Math.PI / 2);
    return { x, z, y: y ?? this.heightAt(x, z), rot: r, angle, cos: Math.cos(angle), sin: Math.sin(angle) };
  }

  toWorld(f: Frame, lx: number, lz: number): [number, number] {
    return [f.x + lx * f.cos + lz * f.sin, f.z - lx * f.sin + lz * f.cos];
  }

  toWorldDir(f: Frame, lx: number, lz: number): [number, number] {
    return [lx * f.cos + lz * f.sin, -lx * f.sin + lz * f.cos];
  }

  addExclusion(x: number, z: number, r: number): void {
    this.exclusions.push({ x, z, r });
  }

  /** Register a mesh for world raycasts. Harvestable meshes are skipped by bullet/crosshair raycasts. */
  addRaycastTarget(obj: THREE.Object3D, harvest = false): void {
    if (!this.raycastTargets.includes(obj)) this.raycastTargets.push(obj);
    if (!harvest && !this.solidTargets.includes(obj)) this.solidTargets.push(obj);
  }

  removeRaycastTarget(obj: THREE.Object3D): void {
    const i = this.raycastTargets.indexOf(obj);
    if (i >= 0) this.raycastTargets.splice(i, 1);
    const j = this.solidTargets.indexOf(obj);
    if (j >= 0) this.solidTargets.splice(j, 1);
  }

  addLootSpot(x: number, y: number, z: number, indoor: boolean, botOk: boolean, poiId: string): void {
    this.lootSpots.push({ x, y, z, indoor, botOk, poiId });
  }

  addBoxCol(cx: number, cy: number, cz: number, w: number, h: number, d: number): BoxCol {
    const col: BoxCol = {
      kind: 'box', minX: cx - w / 2, maxX: cx + w / 2, minZ: cz - d / 2, maxZ: cz + d / 2,
      minY: cy - h / 2, maxY: cy + h / 2, active: true,
    };
    this.registerCol(col);
    return col;
  }

  addCircleCol(x: number, z: number, r: number, minY: number, maxY: number): CircleCol {
    const col: CircleCol = { kind: 'circle', x, z, r, minY, maxY, active: true };
    this.registerCol(col);
    this.circleCols.push(col);
    return col;
  }

  private registerCol(col: StaticCol): void {
    const pad = 1.4;
    let minX: number, maxX: number, minZ: number, maxZ: number;
    if (col.kind === 'box') {
      minX = col.minX - pad; maxX = col.maxX + pad; minZ = col.minZ - pad; maxZ = col.maxZ + pad;
    } else {
      minX = col.x - col.r - pad; maxX = col.x + col.r + pad; minZ = col.z - col.r - pad; maxZ = col.z + col.r + pad;
    }
    const cx0 = Math.floor(minX / CELL), cx1 = Math.floor(maxX / CELL);
    const cz0 = Math.floor(minZ / CELL), cz1 = Math.floor(maxZ / CELL);
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const k = cellKey(cx, cz);
        let arr = this.grid.get(k);
        if (!arr) { arr = []; this.grid.set(k, arr); }
        arr.push(col);
      }
    }
  }

  addPlatform(cx: number, cz: number, w: number, d: number, topY: number): Surface {
    const s: Surface = { minX: cx - w / 2, maxX: cx + w / 2, minZ: cz - d / 2, maxZ: cz + d / 2, y: topY };
    this.platforms.push(s);
    return s;
  }

  addRampSurf(cx: number, cz: number, dirX: number, dirZ: number, width: number, length: number, baseY: number, rise: number): RampSurf {
    const s: RampSurf = { cx, cz, dirX, dirZ, length, width, baseY, rise };
    this.ramps.push(s);
    return s;
  }

  // ------------------------------------------------------------------ terrain math

  buildPaths(): PathSeg[] {
    const byId = (id: string) => POIS.find((p) => p.id === id)!;
    const links: [string, string][] = [
      ['harbor', 'maple'], ['harbor', 'rustworks'], ['harbor', 'cove'], ['harbor', 'cedar'],
      ['harbor', 'sunset'], ['maple', 'cedar'], ['cove', 'sunset'], ['rustworks', 'cove'],
      ['cedar', 'sunset'], ['maple', 'rustworks'],
    ];
    const segs: PathSeg[] = [];
    let i = 0;
    for (const [aId, bId] of links) {
      const a = byId(aId), b = byId(bId);
      const mx = (a.x + b.x) / 2 + Math.sin(i * 2.1 + 0.4) * 12;
      const mz = (a.z + b.z) / 2 + Math.cos(i * 1.7 + 0.9) * 12;
      const pts: [number, number][] = [[a.x, a.z]];
      for (let k = 1; k <= 5; k++) {
        const t = k / 6;
        const u = 1 - t;
        pts.push([u * u * a.x + 2 * u * t * mx + t * t * b.x, u * u * a.z + 2 * u * t * mz + t * t * b.z]);
      }
      pts.push([b.x, b.z]);
      for (let k = 0; k < pts.length - 1; k++) {
        segs.push({ ax: pts[k][0], az: pts[k][1], bx: pts[k + 1][0], bz: pts[k + 1][1] });
      }
      i++;
    }
    return segs;
  }

  pathDistance(x: number, z: number): number {
    let best = 1e9;
    for (const s of this.paths) {
      const d = distToSegment(x, z, s.ax, s.az, s.bx, s.bz);
      if (d < best) best = d;
    }
    return best;
  }

  heightAt(x: number, z: number): number {
    const d = Math.hypot(x, z);
    const edgeNoise = fbm(x * 0.011 + 7.3, z * 0.011 - 2.4) * 26 + fbm(x * 0.035 + 1.2, z * 0.035 + 8.1) * 8;
    const nd = d + edgeNoise;
    const mask = 1 - smoothstep(175, 232, nd);
    let land = 3.4 + (fbm(x * 0.016 + 20, z * 0.016 + 5) * 0.5 + 0.5) * 5.2 + Math.max(0, (d - 70) / 150) * 4.2;
    land += fbm(x * 0.045 + 3, z * 0.045 + 9) * 0.8;
    let h = lerp(-10, land, mask);
    for (const p of POIS) {
      const dp = Math.hypot(x - p.x, z - p.z);
      const t = smoothstep(p.radius * 0.72, p.radius * 1.16, dp);
      h = lerp(p.height, h, t);
    }
    const pd = Math.hypot(x - POND.x, z - POND.z);
    if (pd < POND.radius + 4) {
      const t = smoothstep(POND.radius * 0.42, POND.radius, pd);
      h = lerp(POND.depth, h, t);
    }
    return h;
  }

  terrainColor(x: number, z: number, h: number, out = new THREE.Color()): THREE.Color {
    const n1 = vnoise(x * 0.06 + 11, z * 0.06 + 4);
    const n2 = vnoise(x * 0.19 + 3, z * 0.19 + 8);
    // grass
    const grassA = new THREE.Color(0x7cc652);
    const grassB = new THREE.Color(0x5fae48);
    const grassC = new THREE.Color(0x97d45c);
    out.copy(grassA).lerp(grassB, clamp(n1 * 1.15 - 0.1, 0, 1));
    if (n2 > 0.63) out.lerp(grassC, (n2 - 0.63) * 1.6);
    // higher slopes get a touch warmer / dry
    if (h > 9) out.lerp(new THREE.Color(0xa7c95e), clamp((h - 9) / 6, 0, 0.45));
    // path
    const pd = this.pathDistance(x, z);
    if (pd < 3.6) {
      const edge = 2.2 + (vnoise(x * 0.25, z * 0.25) - 0.5) * 1.4;
      const k = 1 - smoothstep(edge, edge + 1.8, pd);
      if (k > 0) out.lerp(new THREE.Color(0xdcc08a), k * 0.92);
    }
    // plaza stone
    for (const p of POIS) {
      const dp = Math.hypot(x - p.x, z - p.z);
      if (dp < 10.5) {
        const k = 1 - smoothstep(8.2, 10.5, dp);
        const stone = new THREE.Color(0xd9d0b9).lerp(new THREE.Color(0xc4bca6), n2);
        out.lerp(stone, k * 0.95);
      }
    }
    // pond shore
    const pondD = Math.hypot(x - POND.x, z - POND.z);
    if (pondD < POND.radius + 2) {
      const k = 1 - smoothstep(POND.radius * 0.7, POND.radius + 2, pondD);
      out.lerp(new THREE.Color(0xd8c898), k * 0.8);
    }
    // sand / shoreline
    if (h < 1.55) {
      const k = smoothstep(1.55, 0.55, h);
      out.lerp(new THREE.Color(0xedd9a4), k);
    }
    if (h < 0.15) {
      const k = smoothstep(0.15, -0.6, h);
      out.lerp(new THREE.Color(0xcdb988), k);
    }
    return out;
  }

  /** Highest walkable surface at (x,z) that is not above limit. */
  supportHeight(x: number, z: number, limit = 1e9): number {
    let s = Math.max(this.heightAt(x, z), -0.85);
    for (const p of this.platforms) {
      if (p.y > s && p.y <= limit && x >= p.minX && x <= p.maxX && z >= p.minZ && z <= p.maxZ) s = p.y;
    }
    for (const r of this.ramps) {
      const rh = rampHeightAt(r, x, z);
      if (rh !== null && rh > s && rh <= limit) s = rh;
    }
    for (const p of this.buildPlatforms) {
      if (p.y > s && p.y <= limit && x >= p.minX && x <= p.maxX && z >= p.minZ && z <= p.maxZ) s = p.y;
    }
    for (const r of this.buildRamps) {
      const rh = rampHeightAt(r, x, z);
      if (rh !== null && rh > s && rh <= limit) s = rh;
    }
    return s;
  }

  private collideCol(col: StaticCol, arr: number[], radius: number, feetY: number, height: number, stepUp: number): void {
    if (!col.active) return;
    if (col.maxY <= feetY + stepUp + 0.02 || col.minY >= feetY + height) return;
    let px = arr[0], pz = arr[1];
    if (col.kind === 'box') {
      const nx = clamp(px, col.minX, col.maxX);
      const nz = clamp(pz, col.minZ, col.maxZ);
      const dx = px - nx, dz = pz - nz;
      const d2 = dx * dx + dz * dz;
      if (d2 < radius * radius) {
        if (d2 > 1e-7) {
          const d = Math.sqrt(d2);
          const push = (radius - d) / d;
          px += dx * push;
          pz += dz * push;
        } else {
          const dl = px - col.minX, dr = col.maxX - px, dn = pz - col.minZ, df = col.maxZ - pz;
          const m = Math.min(dl, dr, dn, df);
          if (m === dl) px = col.minX - radius;
          else if (m === dr) px = col.maxX + radius;
          else if (m === dn) pz = col.minZ - radius;
          else pz = col.maxZ + radius;
        }
      }
    } else {
      const dx = px - col.x, dz = pz - col.z;
      const rr = radius + col.r;
      const d2 = dx * dx + dz * dz;
      if (d2 < rr * rr) {
        if (d2 > 1e-7) {
          const d = Math.sqrt(d2);
          const push = (rr - d) / d;
          px += dx * push;
          pz += dz * push;
        } else {
          // Exactly on the centre: push out along +X so the body never stays stuck inside.
          px = col.x + rr;
        }
      }
    }
    arr[0] = px;
    arr[1] = pz;
  }

  /** Push a circle horizontally out of solid colliders. Mutates pos.x / pos.z. */
  resolveMovement(pos: THREE.Vector3, radius: number, height: number, feetY: number, stepUp = 0.55): void {
    const arr = [pos.x, pos.z];
    for (let pass = 0; pass < 2; pass++) {
      const ccx = Math.floor(arr[0] / CELL);
      const ccz = Math.floor(arr[1] / CELL);
      for (let ix = ccx - 1; ix <= ccx + 1; ix++) {
        for (let iz = ccz - 1; iz <= ccz + 1; iz++) {
          const cell = this.grid.get(cellKey(ix, iz));
          if (!cell) continue;
          for (const col of cell) this.collideCol(col, arr, radius, feetY, height, stepUp);
        }
      }
      for (const col of this.buildBoxes) this.collideCol(col, arr, radius, feetY, height, stepUp);
    }
    // stay inside the map and away from the absolute edge
    const d = Math.hypot(arr[0], arr[1]);
    const MAXR = 235;
    if (d > MAXR) {
      arr[0] *= MAXR / d;
      arr[1] *= MAXR / d;
    }
    pos.x = arr[0];
    pos.z = arr[1];
  }

  insideSafeCircle(x: number, z: number, cx: number, cz: number, r: number): boolean {
    return Math.hypot(x - cx, z - cz) <= r;
  }

  // ------------------------------------------------------------------ raycasting

  /** Intersect the world (terrain + static meshes + harvestables + builds). Direction must be normalized. */
  raycastWorld(origin: THREE.Vector3, dir: THREE.Vector3, far: number, opts: { harvest?: boolean; terrain?: boolean } = {}): WorldHit | null {
    const useTerrain = opts.terrain !== false;
    const useHarvest = opts.harvest !== false;
    let best: WorldHit | null = null;

    // Nothing on the island is higher than ~14 m, so a ray that starts above that and points up cannot hit terrain.
    if (useTerrain && (dir.y < 0 || origin.y <= 15)) {
      let prevT = 0;
      let prevDiff = origin.y - this.heightAt(origin.x, origin.z);
      if (prevDiff <= 0) {
        best = { distance: 0.01, point: origin.clone(), kind: 'terrain' };
      } else {
        let t = 0.3;
        while (t < far) {
          const px = origin.x + dir.x * t, py = origin.y + dir.y * t, pz = origin.z + dir.z * t;
          if (py < -12) break;
          const diff = py - this.heightAt(px, pz);
          if (diff <= 0) {
            let lo = prevT, hi = t;
            for (let i = 0; i < 9; i++) {
              const mid = (lo + hi) / 2;
              const my = origin.y + dir.y * mid;
              const md = my - this.heightAt(origin.x + dir.x * mid, origin.z + dir.z * mid);
              if (md <= 0) hi = mid; else lo = mid;
            }
            const ht = hi;
            best = { distance: ht, point: new THREE.Vector3(origin.x + dir.x * ht, origin.y + dir.y * ht, origin.z + dir.z * ht), kind: 'terrain' };
            break;
          }
          prevT = t;
          prevDiff = diff;
          t += t < 40 ? 1.4 : t < 120 ? 2.6 : 4.0;
        }
        void prevDiff;
      }
    }

    const ray = this.raycaster;
    ray.set(origin, dir);
    ray.near = 0.02;
    ray.far = far;
    const hits: THREE.Intersection[] = [];
    const targets = useHarvest ? this.raycastTargets : this.solidTargets;
    ray.intersectObjects(targets, false, hits);
    if (this.dynRaycast.length) ray.intersectObjects(this.dynRaycast, false, hits);
    for (const h of hits) {
      if (best && h.distance >= best.distance) continue;
      const ud = h.object.userData ?? {};
      const kind = ud.type === 'build' ? 'build' : ud.type === 'harvest-inst' || ud.type === 'harvest-car' ? 'harvest' : 'static';
      const hit: WorldHit = {
        distance: h.distance,
        point: h.point.clone(),
        kind,
        object: h.object,
        instanceId: h.instanceId,
      };
      if (ud.type === 'harvest-inst' && h.instanceId !== undefined) {
        const hid = (ud.harvestIds as (number | 0)[] | undefined)?.[h.instanceId];
        if (hid) hit.harvestId = hid;
        else continue; // decorative instance
      }
      if (ud.type === 'harvest-car') hit.harvestId = ud.harvestId as number;
      if (ud.type === 'build') hit.buildId = ud.buildId as string;
      best = hit;
    }
    return best;
  }

  private rayAABB(
    ox: number, oy: number, oz: number, dx: number, dy: number, dz: number,
    minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number,
  ): number | null {
    let tmin = 0, tmax = 1e9;
    const axes: [number, number, number, number][] = [
      [ox, dx, minX, maxX], [oy, dy, minY, maxY], [oz, dz, minZ, maxZ],
    ];
    for (const [o, d, lo, hi] of axes) {
      if (Math.abs(d) < 1e-7) {
        if (o < lo || o > hi) return null;
      } else {
        let t1 = (lo - o) / d, t2 = (hi - o) / d;
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
        if (t1 > tmin) tmin = t1;
        if (t2 < tmax) tmax = t2;
        if (tmin > tmax) return null;
      }
    }
    return tmin;
  }

  /**
   * Cheap analytic line-of-sight test used by bots. Terrain + buildings + player-built
   * walls block sight; it does not test every leaf and rock, keeping 23 bots fast.
   */
  losBlocked(origin: THREE.Vector3, target: THREE.Vector3): boolean {
    const dx = target.x - origin.x, dy = target.y - origin.y, dz = target.z - origin.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 0.3) return false;
    const nx = dx / dist, ny = dy / dist, nz = dz / dist;
    const endT = dist - 0.45;
    for (let t = 1.6; t < endT; t += 2.4) {
      if (origin.y + ny * t < this.heightAt(origin.x + nx * t, origin.z + nz * t) + 0.12) return true;
    }
    const seen = new Set<StaticCol>();
    for (let t = 0.5; t < endT; t += 1.7) {
      const cx = Math.floor((origin.x + nx * t) / CELL);
      const cz = Math.floor((origin.z + nz * t) / CELL);
      const cell = this.grid.get(cellKey(cx, cz));
      if (!cell) continue;
      for (const col of cell) {
        if (!col.active || seen.has(col) || col.kind !== 'box') continue;
        seen.add(col);
        const hit = this.rayAABB(origin.x, origin.y, origin.z, nx, ny, nz, col.minX - 0.12, col.minY, col.minZ - 0.12, col.maxX + 0.12, col.maxY, col.maxZ + 0.12);
        if (hit !== null && hit > 0.05 && hit < endT) return true;
      }
    }
    for (const col of this.buildBoxes) {
      if (!col.active) continue;
      const hit = this.rayAABB(origin.x, origin.y, origin.z, nx, ny, nz, col.minX - 0.08, col.minY, col.minZ - 0.08, col.maxX + 0.08, col.maxY, col.maxZ + 0.08);
      if (hit !== null && hit > 0.05 && hit < endT) return true;
    }
    return false;
  }

  getPoi(x: number, z: number, margin = 1.15): PoiDef | null {
    let best: PoiDef | null = null;
    let bestD = 1e9;
    for (const p of this.pois) {
      const d = Math.hypot(x - p.x, z - p.z);
      if (d < p.radius * margin && d < bestD) { best = p; bestD = d; }
    }
    return best;
  }

  getPoiName(x: number, z: number): string {
    const p = this.getPoi(x, z);
    if (p) return p.name;
    if (Math.hypot(x - POND.x, z - POND.z) < POND.radius + 6) return 'Cedar Pond';
    return 'The Wilds';
  }

  // ------------------------------------------------------------------ environment visuals

  private setupEnvironment(): void {
    const scene = this.scene;
    scene.background = new THREE.Color(0x8ec9f5);
    scene.fog = new THREE.Fog(0xbfe0fb, 150, 520);

    const hemi = new THREE.HemisphereLight(0xd6ecff, 0xa2bd8a, 1.6);
    scene.add(hemi);
    const amb = new THREE.AmbientLight(0xffffff, 0.32);
    scene.add(amb);

    const sun = new THREE.DirectionalLight(0xfff0d2, 2.5);
    sun.position.copy(this.sunOffset);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -62;
    sun.shadow.camera.right = 62;
    sun.shadow.camera.top = 62;
    sun.shadow.camera.bottom = -62;
    sun.shadow.camera.near = 10;
    sun.shadow.camera.far = 240;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.05;
    scene.add(sun);
    scene.add(sun.target);
    this.sun = sun;
    // Cool fill light so shaded faces keep their color instead of going black.
    const fill = new THREE.DirectionalLight(0xc4e0ff, 0.85);
    fill.position.set(-70, 55, -60);
    scene.add(fill);

    // Sky dome
    const skyGeo = new THREE.SphereGeometry(850, 32, 20);
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uSunDir: { value: this.sunOffset.clone().normalize() },
      },
      vertexShader: /* glsl */`
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */`
        varying vec3 vDir;
        uniform vec3 uSunDir;
        void main() {
          vec3 d = normalize(vDir);
          float h = d.y;
          vec3 hor = vec3(1.0, 0.86, 0.68);
          vec3 mid = vec3(0.52, 0.79, 0.99);
          vec3 top = vec3(0.17, 0.45, 0.88);
          vec3 col = mix(hor, mid, smoothstep(-0.02, 0.20, h));
          col = mix(col, top, smoothstep(0.18, 0.72, h));
          float sd = max(dot(d, normalize(uSunDir)), 0.0);
          col += vec3(1.0, 0.84, 0.58) * pow(sd, 260.0) * 2.2;
          col += vec3(1.0, 0.72, 0.42) * pow(sd, 12.0) * 0.22;
          // soft high cloud bands
          float band = sin(d.x * 14.0 + d.z * 5.0) * 0.5 + 0.5;
          float wisps = smoothstep(0.58, 0.95, band) * smoothstep(0.08, 0.45, h) * smoothstep(0.9, 0.4, h);
          col = mix(col, vec3(1.0, 0.98, 0.96), wisps * 0.16);
          if (h < 0.0) col = mix(hor, vec3(0.55, 0.75, 0.86), smoothstep(0.0, -0.3, h));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const sky = new THREE.Mesh(skyGeo, this.skyMat);
    sky.frustumCulled = false;
    sky.renderOrder = -20;
    scene.add(sky);
    this.buildWater();
    this.buildClouds();
  }

  private buildTerrain(): void {
    const size = MAP_HALF * 2;
    const seg = 150;
    const geo = new THREE.PlaneGeometry(size, size, seg, seg);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const h = this.heightAt(x, z);
      pos.setY(i, h);
      this.terrainColor(x, z, h, c);
      colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const flat = geo.toNonIndexed();
    flat.computeVertexNormals();
    // Subtle mottled detail texture
    const cv = document.createElement('canvas');
    cv.width = cv.height = 128;
    const ctx = cv.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 128, 128);
    const rng = new RNG(77);
    for (let i = 0; i < 420; i++) {
      const v = 225 + Math.floor(rng.next() * 30);
      ctx.fillStyle = `rgba(${v},${v},${v},0.5)`;
      const r = 2 + rng.next() * 9;
      ctx.beginPath();
      ctx.arc(rng.next() * 128, rng.next() * 128, r, 0, TAU);
      ctx.fill();
    }
    const detail = new THREE.CanvasTexture(cv);
    detail.wrapS = detail.wrapT = THREE.RepeatWrapping;
    detail.repeat.set(70, 70);
    detail.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true, map: detail, roughness: 0.96, metalness: 0, flatShading: true,
    });
    const mesh = new THREE.Mesh(flat, mat);
    mesh.receiveShadow = true;
    mesh.name = 'terrain';
    mesh.frustumCulled = false;
    this.scene.add(mesh);
  }

  private buildWater(): void {
    const geo = new THREE.PlaneGeometry(1500, 1500, 90, 90);
    geo.rotateX(-Math.PI / 2);
    this.waterMat = new THREE.ShaderMaterial({
      transparent: true,
      uniforms: { uTime: { value: 0 } },
      vertexShader: /* glsl */`
        uniform float uTime;
        varying vec3 vW;
        varying float vWave;
        void main() {
          vec3 p = position;
          float t = uTime;
          float w = sin(p.x * 0.09 + t * 1.25) * 0.075 + sin(p.z * 0.13 - t * 1.05) * 0.06 + sin((p.x + p.z) * 0.04 + t * 0.6) * 0.085;
          p.y += w;
          vWave = w;
          vec4 wp = modelMatrix * vec4(p, 1.0);
          vW = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */`
        uniform float uTime;
        varying vec3 vW;
        varying float vWave;
        void main() {
          vec3 deep = vec3(0.07, 0.38, 0.58);
          vec3 shallow = vec3(0.20, 0.64, 0.78);
          vec3 light = vec3(0.70, 0.92, 0.95);
          float ripple = sin(vW.x * 0.55 + uTime * 1.3) * sin(vW.z * 0.62 - uTime * 1.0);
          float fine = sin((vW.x - vW.z) * 0.85 + uTime * 1.7 + vW.z * 0.31) * 0.5 + 0.5;
          float k = smoothstep(-0.9, 1.0, vW.y * 0.7 + ripple * 0.85);
          vec3 col = mix(deep, shallow, 0.4 + 0.22 * k);
          col = mix(col, light, smoothstep(0.2, 0.85, ripple * 0.5 + 0.5) * 0.2);
          col += vec3(1.0, 0.96, 0.85) * smoothstep(0.95, 1.0, fine) * 0.22;
          gl_FragColor = vec4(col, 0.92);
        }
      `,
    });
    const mesh = new THREE.Mesh(geo, this.waterMat);
    mesh.position.y = 0.05;
    mesh.renderOrder = 1;
    mesh.name = 'water';
    this.scene.add(mesh);
  }

  private buildClouds(): void {
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true, transparent: true, opacity: 0.93 });
    const matPink = new THREE.MeshStandardMaterial({ color: 0xffe4d8, roughness: 1, flatShading: true, transparent: true, opacity: 0.9 });
    const geo = new THREE.IcosahedronGeometry(1, 1);
    const rng = new RNG(404);
    for (let i = 0; i < 20; i++) {
      const g = new THREE.Group();
      const n = 3 + Math.floor(rng.next() * 3);
      for (let j = 0; j < n; j++) {
        const m = new THREE.Mesh(geo, rng.chance(0.3) ? matPink : mat);
        const s = rng.range(5, 10);
        m.scale.set(s * rng.range(1.4, 2.1), s * rng.range(0.45, 0.7), s * rng.range(0.9, 1.3));
        m.position.set((j - n / 2) * rng.range(6, 10), rng.range(-1, 2), rng.range(-4, 4));
        m.rotation.y = rng.range(0, TAU);
        g.add(m);
      }
      const x = rng.range(-420, 420), z = rng.range(-380, 380), y = rng.range(88, 132);
      g.position.set(x, y, z);
      this.scene.add(g);
      this.clouds.push({ group: g, speed: rng.range(0.6, 1.8), baseX: x, z, y });
    }
  }

  // ------------------------------------------------------------------ nature scatter

  private getInstancedTemplates(modelId: string): { geo: THREE.BufferGeometry; mat: THREE.Material; rel: THREE.Matrix4 }[] {
    const gltf = this.assets.nature.get(modelId);
    if (!gltf) return [];
    const out: { geo: THREE.BufferGeometry; mat: THREE.Material; rel: THREE.Matrix4 }[] = [];
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        out.push({ geo: m.geometry, mat: m.material as THREE.Material, rel: m.matrixWorld.clone() });
      }
    });
    return out;
  }

  private buildInstances(
    modelId: string, placements: Placement[],
    harvestIds: (number | 0)[], castShadow: boolean, raycast: boolean, layer = 1,
  ): THREE.InstancedMesh[] {
    const templates = this.getInstancedTemplates(modelId);
    const meshes: THREE.InstancedMesh[] = [];
    if (!templates.length || !placements.length) return meshes;
    const base = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const pos = new THREE.Vector3();
    const scl = new THREE.Vector3();
    const countIn = placements.length;
    void layer;
    for (const t of templates) {
      const im = new THREE.InstancedMesh(t.geo, t.mat, countIn);
      for (let i = 0; i < countIn; i++) {
        const p = placements[i];
        e.set(0, p.rotY, 0);
        q.setFromEuler(e);
        pos.set(p.x, p.y, p.z);
        scl.set(p.scale, p.scale * (p.scaleY ?? 1), p.scale);
        base.compose(pos, q, scl);
        base.multiply(t.rel);
        im.setMatrixAt(i, base);
      }
      im.instanceMatrix.needsUpdate = true;
      im.castShadow = castShadow;
      im.receiveShadow = false;
      im.frustumCulled = false;
      im.userData = { type: 'harvest-inst', harvestIds, nature: true };
      this.scene.add(im);
      if (raycast) this.addRaycastTarget(im, true);
      meshes.push(im);
    }
    return meshes;
  }

  private scatterNature(): void {
    const rng = this.rng;
    const treeTypes: { id: string; min: number; max: number; zone: 'any' | 'north' | 'coast' }[] = [
      { id: 'tree_oak', min: 3.5, max: 4.5, zone: 'any' },
      { id: 'tree_default', min: 3.6, max: 4.7, zone: 'any' },
      { id: 'tree_detailed', min: 3.3, max: 4.1, zone: 'any' },
      { id: 'tree_fat', min: 3.6, max: 4.4, zone: 'any' },
      { id: 'tree_default_fall', min: 3.6, max: 4.5, zone: 'any' },
      { id: 'tree_blocks', min: 3.1, max: 3.8, zone: 'any' },
      { id: 'tree_oak_dark', min: 3.7, max: 4.7, zone: 'north' },
      { id: 'tree_detailed_dark', min: 3.4, max: 4.2, zone: 'north' },
      { id: 'tree_cone', min: 4.0, max: 5.0, zone: 'north' },
      { id: 'tree_cone_dark', min: 3.8, max: 4.8, zone: 'north' },
      { id: 'tree_pineTallA_detailed', min: 4.0, max: 5.2, zone: 'north' },
      { id: 'tree_pineRoundC', min: 3.8, max: 4.8, zone: 'north' },
      { id: 'tree_palmDetailedTall', min: 3.6, max: 4.4, zone: 'coast' },
      { id: 'tree_palm', min: 3.8, max: 4.6, zone: 'coast' },
    ];
    const treePlacements = new Map<string, Placement[]>();
    const treeHarvestIds = new Map<string, (number | 0)[]>();
    for (const t of treeTypes) { treePlacements.set(t.id, []); treeHarvestIds.set(t.id, []); }

    const existingTreePos: [number, number][] = [];
    const treeSpots: { x: number; z: number; y: number }[] = [];
    let attempts = 0;
    while (treeSpots.length < 195 && attempts < 6000) {
      attempts++;
      const x = rng.range(-225, 225);
      const z = rng.range(-225, 225);
      if (Math.hypot(x, z) > 222) continue;
      const h = this.heightAt(x, z);
      if (h < 1.1) continue;
      const slope = Math.abs(this.heightAt(x + 2, z) - h) + Math.abs(this.heightAt(x, z + 2) - h);
      if (slope > 2.6) continue;
      let ok = true;
      for (const p of this.pois) {
        if (Math.hypot(x - p.x, z - p.z) < p.radius * 0.86) { ok = false; break; }
      }
      if (!ok) continue;
      if (Math.hypot(x - POND.x, z - POND.z) < POND.radius + 4) continue;
      if (this.pathDistance(x, z) < 5.2) continue;
      for (const e of this.exclusions) {
        if (Math.hypot(x - e.x, z - e.z) < e.r) { ok = false; break; }
      }
      if (!ok) continue;
      for (const [tx, tz] of existingTreePos) {
        if (Math.hypot(x - tx, z - tz) < 4.4) { ok = false; break; }
      }
      if (!ok) continue;
      existingTreePos.push([x, z]);
      treeSpots.push({ x, z, y: h });
    }
    // A few intentional palms around Coral Cove's outer ring
    for (const [px, pz] of [[-8, 100], [-34, 138], [10, 150], [64, 112], [68, 142], [-12, 158], [44, 158]] as [number, number][]) {
      const x = px, z = pz;
      if (this.exclusions.some((e) => Math.hypot(x - e.x, z - e.z) < e.r)) continue;
      const h = this.heightAt(x, z);
      if (h < 0.7) continue;
      treeSpots.push({ x, z, y: h });
    }
    for (const spot of treeSpots) {
      const nearCove = spot.z > 88 && spot.x > -25;
      const north = spot.z < -40 || spot.x < -90;
      let pool = treeTypes.filter((t) => t.zone === 'any' || (t.zone === 'coast' && nearCove) || (t.zone === 'north' && north && !nearCove));
      if (nearCove) {
        // mostly palms near the cove, some broadleaf
        pool = rng.chance(0.62) ? treeTypes.filter((t) => t.zone === 'coast') : treeTypes.filter((t) => t.zone === 'any');
      }
      const type = rng.pick(pool);
      const scale = rng.range(type.min, type.max);
      const hid = this.nextHarvestId++;
      const harvest: Harvestable = {
        id: hid, kind: 'tree', label: 'Tree', material: 'wood', hp: 96, maxHp: 96,
        x: spot.x, y: spot.y, z: spot.z, radius: 0.55, height: 6.5, active: true,
        yieldPerHit: 11, yielded: 0,
      };
      const col = this.addCircleCol(spot.x, spot.z, type.id.startsWith('tree_palm') ? 0.42 : 0.5, spot.y - 2, spot.y + 7);
      harvest.col = col;
      this.harvestables.push(harvest);
      this.harvestById.set(hid, harvest);
      treePlacements.get(type.id)!.push({ x: spot.x, y: spot.y - 0.08, z: spot.z, scale, rotY: rng.range(0, TAU) });
      treeHarvestIds.get(type.id)!.push(hid);
    }
    for (const t of treeTypes) {
      const placements = treePlacements.get(t.id)!;
      if (!placements.length) continue;
      const ids = treeHarvestIds.get(t.id)!;
      const meshes = this.buildInstances(t.id, placements, ids, true, true, 1);
      for (let i = 0; i < placements.length; i++) {
        const hid = ids[i];
        if (!hid) continue;
        const h = this.harvestById.get(hid);
        if (!h) continue;
        h.instanceRefs = meshes.map((m) => {
          const orig = new THREE.Matrix4();
          m.getMatrixAt(i, orig);
          return { mesh: m, index: i, orig };
        });
        h.height = 4.5 + 2 * (placements[i].scale / 4);
      }
    }

    // ---- Harvestable large rocks
    const rockTypes = ['rock_largeA', 'rock_largeC', 'rock_largeE', 'rock_tallA'];
    const rockPlace = new Map<string, Placement[]>();
    const rockIds = new Map<string, (number | 0)[]>();
    for (const id of rockTypes) { rockPlace.set(id, []); rockIds.set(id, []); }
    const existingRock: [number, number][] = [];
    let ra = 0;
    while (existingRock.length < 64 && ra < 3000) {
      ra++;
      const x = rng.range(-215, 215), z = rng.range(-215, 215);
      if (Math.hypot(x, z) > 212) continue;
      const h = this.heightAt(x, z);
      if (h < 1.0) continue;
      if (POND && Math.hypot(x - POND.x, z - POND.z) < POND.radius + 3) continue;
      let ok = true;
      for (const p of this.pois) if (Math.hypot(x - p.x, z - p.z) < p.radius * 0.8) { ok = false; break; }
      if (!ok || this.pathDistance(x, z) < 4.2) continue;
      for (const e of this.exclusions) if (Math.hypot(x - e.x, z - e.z) < e.r) { ok = false; break; }
      if (!ok) continue;
      for (const [tx, tz] of existingTreePos) if (Math.hypot(x - tx, z - tz) < 2.8) { ok = false; break; }
      if (!ok) continue;
      for (const [tx, tz] of existingRock) if (Math.hypot(x - tx, z - tz) < 7.5) { ok = false; break; }
      if (!ok) continue;
      existingRock.push([x, z]);
      const id = rockTypes[Math.floor(rng.next() * rockTypes.length)];
      const scale = rng.range(2.6, 4.2);
      const hid = this.nextHarvestId++;
      const harvest: Harvestable = {
        id: hid, kind: 'rock', label: 'Rock', material: 'brick', hp: 120, maxHp: 120,
        x, y: h, z, radius: 1.0, height: 1.4, active: true, yieldPerHit: 12, yielded: 0,
      };
      const col = this.addCircleCol(x, z, 0.55 + scale * 0.19, h - 2, h + 2.2);
      harvest.col = col;
      this.harvestables.push(harvest);
      this.harvestById.set(hid, harvest);
      rockPlace.get(id)!.push({ x, y: h - 0.1, z, scale, scaleY: 1.45, rotY: rng.range(0, TAU) });
      rockIds.get(id)!.push(hid);
    }
    for (const id of rockTypes) {
      const placements = rockPlace.get(id)!;
      if (!placements.length) continue;
      const ids = rockIds.get(id)!;
      const meshes = this.buildInstances(id, placements, ids, true, true, 1);
      for (let i = 0; i < placements.length; i++) {
        const h = this.harvestById.get(ids[i]);
        if (h) h.instanceRefs = meshes.map((m) => {
          const orig = new THREE.Matrix4();
          m.getMatrixAt(i, orig);
          return { mesh: m, index: i, orig };
        });
      }
    }

    // ---- Small decorative rocks (no collision, no raycast)
    const decoRockTypes = ['rock_smallA', 'rock_smallC', 'rock_smallFlatA'];
    for (const id of decoRockTypes) {
      const placements: Placement[] = [];
      for (let i = 0; i < 46; i++) {
        const x = rng.range(-205, 205), z = rng.range(-205, 205);
        const h = this.heightAt(x, z);
        if (h < 0.6) continue;
        if (this.exclusions.some((e) => Math.hypot(x - e.x, z - e.z) < e.r)) continue;
        if (this.pathDistance(x, z) < 3) continue;
        placements.push({ x, y: h - 0.05, z, scale: rng.range(1.4, 3.1), scaleY: 1.2, rotY: rng.range(0, TAU) });
      }
      this.buildInstances(id, placements, placements.map(() => 0), true, false, 2);
    }

    // ---- Bushes, grass, flowers (no collision, no raycast)
    const foliage: { id: string; count: number; min: number; max: number; poiOk?: boolean }[] = [
      { id: 'plant_bushLarge', count: 84, min: 2.6, max: 4.0 },
      { id: 'plant_bush', count: 70, min: 2.6, max: 4.2 },
      { id: 'plant_bushSmall', count: 60, min: 2.4, max: 4.0 },
      { id: 'grass_leafsLarge', count: 330, min: 1.7, max: 3.0, poiOk: true },
      { id: 'grass_large', count: 260, min: 1.8, max: 3.1, poiOk: true },
      { id: 'flower_redA', count: 60, min: 2.0, max: 3.2, poiOk: true },
      { id: 'flower_yellowA', count: 60, min: 2.0, max: 3.2, poiOk: true },
      { id: 'flower_purpleA', count: 60, min: 2.0, max: 3.2, poiOk: true },
    ];
    for (const f of foliage) {
      const placements: Placement[] = [];
      let tries = 0;
      while (placements.length < f.count && tries < f.count * 14) {
        tries++;
        const x = rng.range(-212, 212), z = rng.range(-212, 212);
        const h = this.heightAt(x, z);
        if (h < 1.0) continue;
        let inCore = false;
        for (const p of this.pois) {
          const d = Math.hypot(x - p.x, z - p.z);
          if (d < 9.5) { inCore = true; break; }
          if (!f.poiOk && d < p.radius * 0.9) { inCore = true; break; }
        }
        if (inCore) continue;
        if (Math.hypot(x - POND.x, z - POND.z) < POND.radius * 0.72) continue;
        if (this.pathDistance(x, z) < 2.6) continue;
        if (this.exclusions.some((e) => Math.hypot(x - e.x, z - e.z) < e.r * 0.85)) continue;
        const sc = rng.range(f.min, f.max);
        placements.push({ x, y: h - 0.02, z, scale: sc, rotY: rng.range(0, TAU) });
      }
      this.buildInstances(f.id, placements, placements.map(() => 0), false, false, 2);
    }
  }

  // ------------------------------------------------------------------ harvestables

  getHarvestable(id: number): Harvestable | undefined {
    return this.harvestById.get(id);
  }

  /** Restore all harvestables and clear dynamic build data. Call before each new match. */
  reset(): void {
    this.buildBoxes.length = 0;
    this.buildPlatforms.length = 0;
    this.buildRamps.length = 0;
    this.dynRaycast.length = 0;
    for (const h of this.harvestables) {
      h.hp = h.maxHp;
      h.active = true;
      h.yielded = 0;
      if (h.col) h.col.active = true;
      if (h.instanceRefs) {
        for (const ref of h.instanceRefs) {
          ref.mesh.setMatrixAt(ref.index, ref.orig);
          ref.mesh.instanceMatrix.needsUpdate = true;
        }
      }
      if (h.group) {
        h.group.visible = true;
        if (h.platform && !this.platforms.includes(h.platform)) this.platforms.push(h.platform);
        if (h.hitMeshes) {
          for (const m of h.hitMeshes) this.addRaycastTarget(m, true);
        }
      }
    }
  }

  /** Apply pickaxe damage to a harvestable. Returns material yielded and whether it broke. */
  hitHarvestable(h: Harvestable, dmg: number): { material: MaterialType; yielded: number; depleted: boolean; label: string } {
    if (!h.active) return { material: h.material, yielded: 0, depleted: true, label: h.label };
    h.hp -= dmg;
    let yielded = h.yieldPerHit;
    let depleted = false;
    if (h.hp <= 0) {
      h.hp = 0;
      h.active = false;
      depleted = true;
      h.col && (h.col.active = false);
      if (h.instanceRefs) {
        for (const ref of h.instanceRefs) {
          ref.mesh.setMatrixAt(ref.index, ZERO_MATRIX);
          ref.mesh.instanceMatrix.needsUpdate = true;
        }
      }
      if (h.group) h.group.visible = false;
      if (h.hitMeshes) {
        for (const m of h.hitMeshes) this.removeRaycastTarget(m);
      }
      if (h.platform) {
        const i = this.platforms.indexOf(h.platform);
        if (i >= 0) this.platforms.splice(i, 1);
      }
    }
    h.yielded += yielded;
    return { material: h.material, yielded, depleted, label: h.label };
  }

  /** Find the best nearby harvestable for a pickaxe swing. */
  findHarvestableNear(x: number, z: number, yaw: number, maxDist = 3.8): Harvestable | null {
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    let best: Harvestable | null = null;
    let bestScore = 1e9;
    for (const h of this.harvestables) {
      if (!h.active) continue;
      const dx = h.x - x, dz = h.z - z;
      const d = Math.hypot(dx, dz);
      if (d > maxDist + h.radius) continue;
      const dot = (dx * fx + dz * fz) / (d || 1);
      if (d > 1.2 && dot < 0.25) continue;
      const score = d - dot * 2.2 - h.radius * 0.4;
      if (score < bestScore) { best = h; bestScore = score; }
    }
    return best;
  }

  createCar(group: THREE.Group, col: BoxCol, platform: Surface, x: number, y: number, z: number): Harvestable {
    const hid = this.nextHarvestId++;
    const hitMeshes: THREE.Object3D[] = [];
    group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.userData = { type: 'harvest-car', harvestId: hid };
        hitMeshes.push(m);
        this.addRaycastTarget(m, true);
      }
    });
    this.scene.add(group);
    const h: Harvestable = {
      id: hid, kind: 'car', label: 'Scrap Car', material: 'metal', hp: 180, maxHp: 180,
      x, y, z, radius: 1.4, height: 1.8, active: true, yieldPerHit: 14, yielded: 0,
      col, group, hitMeshes, platform,
    };
    this.harvestables.push(h);
    this.harvestById.set(hid, h);
    return h;
  }

  registerWindmill(group: THREE.Object3D, speed: number): void {
    this.windmillBlades.push({ group, speed });
  }

  // ------------------------------------------------------------------ minimap

  private bakeMinimap(): HTMLCanvasElement {
    const size = 384;
    const cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const ctx = cv.getContext('2d')!;
    const img = ctx.createImageData(size, size);
    const c = new THREE.Color();
    const half = MINIMAP_HALF;
    for (let py = 0; py < size; py++) {
      for (let px = 0; px < size; px++) {
        const x = (px / (size - 1) * 2 - 1) * half;
        const z = (py / (size - 1) * 2 - 1) * half;
        const h = this.heightAt(x, z);
        const idx = (py * size + px) * 4;
        if (h < 0.05) {
          const deep = clamp(-h / 5, 0, 1);
          img.data[idx] = Math.round(lerp(112, 40, deep));
          img.data[idx + 1] = Math.round(lerp(206, 138, deep));
          img.data[idx + 2] = Math.round(lerp(222, 178, deep));
          img.data[idx + 3] = 255;
          continue;
        }
        this.terrainColor(x, z, h, c);
        const hL = this.heightAt(x - 2, z - 2);
        const hR = this.heightAt(x + 2, z + 2);
        const shade = clamp(0.95 + (hL - hR) * 0.055 + (h - 5) * 0.008, 0.62, 1.22);
        img.data[idx] = clamp(Math.round(c.r * 255 * shade), 0, 255);
        img.data[idx + 1] = clamp(Math.round(c.g * 255 * shade), 0, 255);
        img.data[idx + 2] = clamp(Math.round(c.b * 255 * shade), 0, 255);
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    // Water border tint
    const grd = ctx.createRadialGradient(size / 2, size / 2, size * 0.36, size / 2, size / 2, size * 0.52);
    grd.addColorStop(0, 'rgba(0,0,0,0)');
    grd.addColorStop(1, 'rgba(8,42,78,0.35)');
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, size, size);
    return cv;
  }

  // ------------------------------------------------------------------ update

  update(dt: number, time: number, focus: THREE.Vector3): void {
    this.waterMat.uniforms.uTime.value = time;
    for (const c of this.clouds) {
      c.baseX += c.speed * dt;
      if (c.baseX > 460) c.baseX = -460;
      c.group.position.set(c.baseX, c.y + Math.sin(time * 0.25 + c.z * 0.01) * 1.8, c.z);
    }
    for (const w of this.windmillBlades) w.group.rotation.z += w.speed * dt;
    // Sun follows the player so shadows stay crisp.
    this.sun.position.copy(focus).add(this.sunOffset);
    this.sun.target.position.copy(focus);
    this.sun.target.updateMatrixWorld();
  }
}

export { STORM_START_RADIUS, dist2D };
