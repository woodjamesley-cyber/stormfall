import * as THREE from 'three';
import {
  BUILD_CELL, BUILD_COST, BUILD_HEIGHT, type BuildPieceType, type MaterialType,
} from './config';
import type { BoxCol, RampSurf, Surface, World } from './world';
import { clamp } from './utils';

export interface WallSpec {
  type: 'wall';
  axis: 'x' | 'z';
  line: number;
  cellCoord: number;
  baseY: number;
}

export interface FloorSpec {
  type: 'floor';
  cx: number;
  cz: number;
  y: number;
}

export interface RampSpec {
  type: 'ramp';
  cx: number;
  cz: number;
  baseY: number;
  dirX: number;
  dirZ: number;
}

export interface RoofSpec {
  type: 'roof';
  cx: number;
  cz: number;
  baseY: number;
}

export type BuildSpec = WallSpec | FloorSpec | RampSpec | RoofSpec;

export interface BuildPiece {
  id: string;
  type: BuildPieceType;
  material: MaterialType;
  hp: number;
  maxHp: number;
  mesh: THREE.Mesh;
  col?: BoxCol;
  platform?: Surface;
  ramp?: RampSurf;
  cx: number;
  cy: number;
  cz: number;
}

export interface PlaceCheck {
  ok: boolean;
  reason: 'ok' | 'duplicate' | 'blocked' | 'limit';
}

const CELL = BUILD_CELL;
/** Wall meshes reach this far below their base so they never float on slopes. */
const WALL_SKIRT = 0.4;
/** Floor top sits this far above the builder's feet, inside the 0.42 m step-up limit. */
const FLOOR_STEP = 0.4;
/** Vertical offset of the ramp slab's top face from its centre plane (half thickness * cos 45°). */
const RAMP_TOP_OFFSET = 0.13 * Math.SQRT1_2;

function snapY(feetY: number): number {
  return Math.round(feetY * 2) / 2;
}

/** Snap down to the half-metre grid so ramps never start above the builder's feet. */
function snapDown(feetY: number): number {
  return Math.floor(feetY * 2 + 1e-6) / 2;
}

export class BuildManager {
  readonly group = new THREE.Group();
  pieces = new Map<string, BuildPiece>();
  private world: World;
  private mats: Record<MaterialType, THREE.MeshStandardMaterial>;
  private geos: Record<string, THREE.BufferGeometry>;
  private ghost: THREE.Mesh;
  private ghostEdges: THREE.LineSegments;
  private ghostMat: THREE.MeshBasicMaterial;
  private ghostLineMat: THREE.LineBasicMaterial;
  private edgeGeos: Record<string, THREE.BufferGeometry> = {};
  private byId = new Map<string, { key: string; piece: BuildPiece }>();
  private nextId = 1;
  ghostVisible = false;

  constructor(scene: THREE.Scene, world: World) {
    this.world = world;
    scene.add(this.group);
    this.mats = {
      wood: this.makeBuildMat('wood', 0xc78e5a, '#8c5a33'),
      brick: this.makeBuildMat('brick', 0xd97963, '#8f4335'),
      metal: this.makeBuildMat('metal', 0x9fb5ca, '#4f657a'),
    };
    this.geos = {
      wallX: new THREE.BoxGeometry(0.26, BUILD_HEIGHT + WALL_SKIRT, 4),
      wallZ: new THREE.BoxGeometry(4, BUILD_HEIGHT + WALL_SKIRT, 0.26),
      floor: new THREE.BoxGeometry(4, FLOOR_STEP, 4),
      ramp: new THREE.BoxGeometry(4, 0.26, Math.hypot(4, 4)).rotateX(-Math.PI / 4),
      roof: new THREE.CylinderGeometry(1.7, 2.83, 1.4, 4).rotateY(Math.PI / 4),
    };
    this.ghostMat = new THREE.MeshBasicMaterial({
      color: 0x53e6ff, transparent: true, opacity: 0.34, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    });
    this.ghostLineMat = new THREE.LineBasicMaterial({ color: 0x9df3ff, transparent: true, opacity: 0.9, toneMapped: false });
    this.ghost = new THREE.Mesh(this.geos.wallX, this.ghostMat);
    this.ghost.renderOrder = 6;
    this.ghost.frustumCulled = false;
    this.ghost.visible = false;
    scene.add(this.ghost);
    this.ghostEdges = new THREE.LineSegments(new THREE.EdgesGeometry(this.geos.wallX), this.ghostLineMat);
    this.ghostEdges.frustumCulled = false;
    this.ghostEdges.renderOrder = 7;
    this.ghostEdges.visible = false;
    scene.add(this.ghostEdges);
  }

  private makeBuildMat(name: MaterialType, color: number, lineColor: string): THREE.MeshStandardMaterial {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 64;
    const ctx = cv.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 64, 64);
    ctx.strokeStyle = lineColor;
    if (name === 'wood') {
      ctx.lineWidth = 2.4;
      for (let x = 0; x <= 64; x += 16) {
        ctx.globalAlpha = 0.5;
        ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, 64); ctx.stroke();
        ctx.globalAlpha = 0.16;
        ctx.beginPath(); ctx.moveTo(x + 3, 0); ctx.lineTo(x + 3, 64); ctx.stroke();
      }
    } else if (name === 'brick') {
      ctx.lineWidth = 2.6;
      ctx.globalAlpha = 0.5;
      for (let y = 0; y <= 64; y += 16) {
        ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(64, y + 0.5); ctx.stroke();
        const off = (y / 16) % 2 === 0 ? 0 : 16;
        for (let x = off; x <= 64; x += 32) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + 16); ctx.stroke(); }
      }
    } else {
      ctx.lineWidth = 2;
      ctx.globalAlpha = 0.5;
      ctx.strokeRect(3, 3, 58, 58);
      ctx.beginPath(); ctx.moveTo(0, 32.5); ctx.lineTo(64, 32.5); ctx.stroke();
      ctx.globalAlpha = 0.3;
      for (let x = 8; x < 64; x += 16) {
        ctx.beginPath(); ctx.arc(x, 8, 1.6, 0, Math.PI * 2); ctx.fillStyle = '#304458'; ctx.fill();
        ctx.beginPath(); ctx.arc(x, 56, 1.6, 0, Math.PI * 2); ctx.fill();
      }
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return new THREE.MeshStandardMaterial({
      color, map: tex, roughness: name === 'metal' ? 0.45 : 0.82, metalness: name === 'metal' ? 0.45 : 0.02,
    });
  }

  setMaterial(material: MaterialType): void {
    this.currentMaterial = material;
  }
  currentMaterial: MaterialType = 'wood';

  cycleMaterial(): MaterialType {
    const order: MaterialType[] = ['wood', 'brick', 'metal'];
    const i = order.indexOf(this.currentMaterial);
    this.currentMaterial = order[(i + 1) % order.length];
    return this.currentMaterial;
  }

  // ------------------------------------------------------------------ placement specs

  computeSpec(x: number, z: number, yaw: number, feetY: number, type: BuildPieceType): BuildSpec {
    const dx = Math.sin(yaw), dz = Math.cos(yaw);
    const tx = x + dx * 2.2, tz = z + dz * 2.2;
    const cx = Math.floor(tx / CELL), cz = Math.floor(tz / CELL);
    const pcx = Math.floor(x / CELL), pcz = Math.floor(z / CELL);
    const levelY = snapY(feetY);
    const domX = Math.abs(dx) >= Math.abs(dz);
    if (type === 'wall') {
      if (domX) {
        const crossing = cx !== pcx;
        const line = dx > 0 ? (crossing ? cx * CELL : (cx + 1) * CELL) : (crossing ? (cx + 1) * CELL : cx * CELL);
        return { type: 'wall', axis: 'x', line, cellCoord: cz, baseY: levelY };
      }
      const crossing = cz !== pcz;
      const line = dz > 0 ? (crossing ? cz * CELL : (cz + 1) * CELL) : (crossing ? (cz + 1) * CELL : cz * CELL);
      return { type: 'wall', axis: 'z', line, cellCoord: cx, baseY: levelY };
    }
    // Floor, roof and ramp always go in the cell ahead of the builder, never in the builder's own cell.
    let acx = Math.floor((x + dx * 3.0) / CELL), acz = Math.floor((z + dz * 3.0) / CELL);
    if (acx === pcx && acz === pcz) {
      if (domX) acx = pcx + (dx >= 0 ? 1 : -1);
      else acz = pcz + (dz >= 0 ? 1 : -1);
    }
    if (type === 'floor') {
      // Always a low step from the builder's feet: walkable (<= 0.42 m), flush with the ground, and
      // quantised to 0.1 m so two placements in the same cell share one key instead of overlapping.
      const floorY = Math.floor((feetY + FLOOR_STEP) * 10 + 1e-6) / 10;
      return { type: 'floor', cx: acx, cz: acz, y: floorY };
    }
    if (type === 'roof') {
      return { type: 'roof', cx: acx, cz: acz, baseY: levelY + BUILD_HEIGHT };
    }
    // ramp: start at or below the feet so its low edge never floats and can always be stepped onto
    const rampBase = snapDown(feetY);
    if (domX) return { type: 'ramp', cx: acx, cz: acz, baseY: rampBase, dirX: dx > 0 ? 1 : -1, dirZ: 0 };
    return { type: 'ramp', cx: acx, cz: acz, baseY: rampBase, dirX: 0, dirZ: dz > 0 ? 1 : -1 };
  }

  private specKey(spec: BuildSpec): string {
    switch (spec.type) {
      case 'wall': return spec.axis === 'x' ? `wx:${spec.line}:${spec.cellCoord}:${spec.baseY}` : `wz:${spec.line}:${spec.cellCoord}:${spec.baseY}`;
      case 'floor': return `f:${spec.cx}:${spec.cz}:${spec.y}`;
      case 'roof': return `rf:${spec.cx}:${spec.cz}:${spec.baseY}`;
      case 'ramp': return `r:${spec.cx}:${spec.cz}:${spec.baseY}:${spec.dirX}:${spec.dirZ}`;
    }
  }

  validate(spec: BuildSpec, px: number, pz: number, feetY: number, isBot = false): PlaceCheck {
    if (this.pieces.size >= 260) return { ok: false, reason: 'limit' };
    if (this.pieces.has(this.specKey(spec))) return { ok: false, reason: 'duplicate' };
    const pcx = Math.floor(px / CELL), pcz = Math.floor(pz / CELL);
    if (spec.type === 'wall') {
      // reject if the wall would overlap the builder
      const col = this.wallAABB(spec);
      if (col.maxY > feetY + 0.45 && col.minY < feetY + 1.8) {
        const nx = clamp(px, col.minX, col.maxX);
        const nz = clamp(pz, col.minZ, col.maxZ);
        if (Math.hypot(px - nx, pz - nz) < 0.46) return { ok: false, reason: 'blocked' };
      }
    } else if (spec.type === 'ramp' && !isBot) {
      if (spec.cx === pcx && spec.cz === pcz) return { ok: false, reason: 'blocked' };
    } else if (spec.type === 'floor' && !isBot) {
      // Do not drop a floor slab through the builder's legs when standing on a cell edge.
      const minX = spec.cx * CELL, maxX = minX + CELL, minZ = spec.cz * CELL, maxZ = minZ + CELL;
      const nx = clamp(px, minX, maxX), nz = clamp(pz, minZ, maxZ);
      if (Math.hypot(px - nx, pz - nz) < 0.34) return { ok: false, reason: 'blocked' };
    }
    return { ok: true, reason: 'ok' };
  }

  private wallAABB(spec: WallSpec): { minX: number; maxX: number; minZ: number; maxZ: number; minY: number; maxY: number } {
    if (spec.axis === 'x') {
      return { minX: spec.line - 0.15, maxX: spec.line + 0.15, minZ: spec.cellCoord * CELL, maxZ: spec.cellCoord * CELL + CELL, minY: spec.baseY, maxY: spec.baseY + BUILD_HEIGHT };
    }
    return { minX: spec.cellCoord * CELL, maxX: spec.cellCoord * CELL + CELL, minZ: spec.line - 0.15, maxZ: spec.line + 0.15, minY: spec.baseY, maxY: spec.baseY + BUILD_HEIGHT };
  }

  // ------------------------------------------------------------------ ghost preview

  updateGhost(spec: BuildSpec, colorState: 'valid' | 'blocked' | 'poor'): void {
    let geoKey: string;
    let pos: [number, number, number];
    let rotY = 0;
    if (spec.type === 'wall') {
      const wy = spec.baseY + BUILD_HEIGHT / 2 - WALL_SKIRT / 2;
      if (spec.axis === 'x') {
        geoKey = 'wallX';
        pos = [spec.line, wy, spec.cellCoord * CELL + 2];
      } else {
        geoKey = 'wallZ';
        pos = [spec.cellCoord * CELL + 2, wy, spec.line];
      }
    } else if (spec.type === 'floor') {
      geoKey = 'floor';
      pos = [spec.cx * CELL + 2, spec.y - FLOOR_STEP / 2, spec.cz * CELL + 2];
    } else if (spec.type === 'ramp') {
      geoKey = 'ramp';
      pos = [spec.cx * CELL + 2, spec.baseY + 2 - RAMP_TOP_OFFSET, spec.cz * CELL + 2];
      rotY = Math.atan2(spec.dirX, spec.dirZ);
    } else {
      geoKey = 'roof';
      pos = [spec.cx * CELL + 2, spec.baseY + 0.7, spec.cz * CELL + 2];
    }
    const geo = this.geos[geoKey];
    if (this.ghost.geometry !== geo) {
      this.ghost.geometry = geo;
      if (!this.edgeGeos[geoKey]) this.edgeGeos[geoKey] = new THREE.EdgesGeometry(geo);
      this.ghostEdges.geometry = this.edgeGeos[geoKey];
    }
    const col = colorState === 'valid' ? '#53e6ff' : colorState === 'poor' ? '#ffb347' : '#ff5a6e';
    this.ghostMat.color.set(col);
    this.ghostLineMat.color.set(col);
    this.ghost.position.set(pos[0], pos[1], pos[2]);
    this.ghost.rotation.set(0, rotY, 0);
    this.ghostEdges.position.copy(this.ghost.position);
    this.ghostEdges.rotation.copy(this.ghost.rotation);
    this.ghost.visible = true;
    this.ghostEdges.visible = true;
    this.ghostVisible = true;
  }

  hideGhost(): void {
    this.ghost.visible = false;
    this.ghostEdges.visible = false;
    this.ghostVisible = false;
  }

  // ------------------------------------------------------------------ create / destroy

  place(spec: BuildSpec, material: MaterialType, ghost = false): BuildPiece | null {
    const key = this.specKey(spec);
    if (this.pieces.has(key)) return null;
    const id = `b${this.nextId++}`;
    let mesh: THREE.Mesh;
    let col: BoxCol | undefined;
    let platform: Surface | undefined;
    let ramp: RampSurf | undefined;
    let cx = 0, cy = 0, cz = 0;

    if (spec.type === 'wall') {
      cx = spec.axis === 'x' ? spec.line : spec.cellCoord * CELL + 2;
      cy = spec.baseY + 2;
      cz = spec.axis === 'x' ? spec.cellCoord * CELL + 2 : spec.line;
      mesh = new THREE.Mesh(this.geos[spec.axis === 'x' ? 'wallX' : 'wallZ'], this.mats[material]);
      mesh.position.set(cx, spec.baseY + BUILD_HEIGHT / 2 - WALL_SKIRT / 2, cz);
      const aabb = this.wallAABB(spec);
      col = {
        kind: 'box', minX: aabb.minX, maxX: aabb.maxX, minZ: aabb.minZ, maxZ: aabb.maxZ,
        minY: aabb.minY, maxY: aabb.maxY, active: true,
      };
      this.world.buildBoxes.push(col);
    } else if (spec.type === 'floor') {
      cx = spec.cx * CELL + 2;
      cz = spec.cz * CELL + 2;
      cy = spec.y - FLOOR_STEP / 2;
      mesh = new THREE.Mesh(this.geos.floor, this.mats[material]);
      mesh.position.set(cx, cy, cz);
      platform = { minX: spec.cx * CELL, maxX: spec.cx * CELL + CELL, minZ: spec.cz * CELL, maxZ: spec.cz * CELL + CELL, y: spec.y };
      this.world.buildPlatforms.push(platform);
    } else if (spec.type === 'ramp') {
      cx = spec.cx * CELL + 2;
      cz = spec.cz * CELL + 2;
      cy = spec.baseY + 2;
      mesh = new THREE.Mesh(this.geos.ramp, this.mats[material]);
      mesh.position.set(cx, spec.baseY + 2 - RAMP_TOP_OFFSET, cz);
      mesh.rotation.y = Math.atan2(spec.dirX, spec.dirZ);
      ramp = { cx, cz, dirX: spec.dirX, dirZ: spec.dirZ, length: CELL, width: CELL, baseY: spec.baseY, rise: BUILD_HEIGHT };
      this.world.buildRamps.push(ramp);
    } else {
      cx = spec.cx * CELL + 2;
      cz = spec.cz * CELL + 2;
      cy = spec.baseY + 0.7;
      mesh = new THREE.Mesh(this.geos.roof, this.mats[material]);
      mesh.position.set(cx, cy, cz);
      platform = { minX: cx - 1.2, maxX: cx + 1.2, minZ: cz - 1.2, maxZ: cz + 1.2, y: spec.baseY + 1.4 };
      this.world.buildPlatforms.push(platform);
    }
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData = { type: 'build', buildId: id };
    void ghost;
    this.group.add(mesh);
    this.world.dynRaycast.push(mesh);
    const hp = material === 'wood' ? 150 : material === 'brick' ? 220 : 300;
    const piece: BuildPiece = { id, type: spec.type, material, hp, maxHp: hp, mesh, col, platform, ramp, cx, cy, cz };
    this.pieces.set(key, piece);
    this.byId.set(id, { key, piece });
    return piece;
  }

  damagePiece(id: string, dmg: number): { destroyed: boolean; piece: BuildPiece } | null {
    const entry = this.byId.get(id);
    if (!entry) return null;
    const { key, piece } = entry;
    piece.hp -= dmg;
    if (piece.hp <= 0) {
      this.removePiece(key, piece);
      return { destroyed: true, piece };
    }
    return { destroyed: false, piece };
  }

  private removePiece(key: string, piece: BuildPiece): void {
    this.pieces.delete(key);
    this.byId.delete(piece.id);
    this.group.remove(piece.mesh);
    const di = this.world.dynRaycast.indexOf(piece.mesh);
    if (di >= 0) this.world.dynRaycast.splice(di, 1);
    if (piece.col) {
      piece.col.active = false;
      const i = this.world.buildBoxes.indexOf(piece.col);
      if (i >= 0) this.world.buildBoxes.splice(i, 1);
    }
    if (piece.platform) {
      const i = this.world.buildPlatforms.indexOf(piece.platform);
      if (i >= 0) this.world.buildPlatforms.splice(i, 1);
    }
    if (piece.ramp) {
      const i = this.world.buildRamps.indexOf(piece.ramp);
      if (i >= 0) this.world.buildRamps.splice(i, 1);
    }
  }

  /** All pieces with a similar center (for UI feedback / tests). */
  list(): BuildPiece[] {
    return [...this.pieces.values()];
  }

  get cost(): number {
    return BUILD_COST;
  }

  /** Find the nearest build piece to a world point (for pickaxe harvesting). */
  findPieceNear(x: number, z: number, y: number, maxDist = 3.4): BuildPiece | null {
    let best: BuildPiece | null = null;
    let bestD = maxDist;
    for (const p of this.pieces.values()) {
      if (Math.abs(p.cy - (y + 1.0)) > 4.2) continue;
      const d = Math.hypot(p.cx - x, p.cz - z);
      if (d < bestD) { best = p; bestD = d; }
    }
    return best;
  }

  clear(): void {
    for (const [key, piece] of [...this.pieces.entries()]) this.removePiece(key, piece);
    this.byId.clear();
    this.world.buildBoxes.length = 0;
    this.world.buildPlatforms.length = 0;
    this.world.buildRamps.length = 0;
    this.world.dynRaycast.length = 0;
    this.hideGhost();
    this.group.clear();
  }

  dispose(): void {
    this.clear();
    this.group.removeFromParent();
    this.ghost.removeFromParent();
    this.ghostEdges.removeFromParent();
  }
}
