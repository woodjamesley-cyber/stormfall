import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { AssetPack } from './assets';
import type { Frame, World } from './world';

type TexKind = 'siding' | 'wood' | 'roof' | 'metal' | 'brick' | 'stone' | 'plaster';

interface MatDef {
  color: number;
  tex?: TexKind;
  rough?: number;
  metal?: number;
  emissive?: number;
  emissiveInt?: number;
  transparent?: boolean;
}

const MAT_DEFS: Record<string, MatDef> = {
  wood: { color: 0xb98556, tex: 'wood' },
  woodDark: { color: 0x7a5338, tex: 'wood' },
  trimWhite: { color: 0xf7f1e4, tex: 'plaster' },
  trimDark: { color: 0x3f3c42 },
  stone: { color: 0xaaa698, tex: 'stone' },
  stoneDark: { color: 0x7c7972, tex: 'stone' },
  roofRed: { color: 0xc9553d, tex: 'roof' },
  roofSlate: { color: 0x495a70, tex: 'roof' },
  roofTeal: { color: 0x2f9292, tex: 'roof' },
  roofGold: { color: 0xd8a439, tex: 'roof' },
  roofBrown: { color: 0x75503c, tex: 'roof' },
  wallCream: { color: 0xf4e3c1, tex: 'siding' },
  wallCoral: { color: 0xf08a72, tex: 'siding' },
  wallMint: { color: 0x9edcc5, tex: 'siding' },
  wallSky: { color: 0x9dc9ef, tex: 'siding' },
  wallLemon: { color: 0xf2d26a, tex: 'siding' },
  wallRose: { color: 0xf1b4c5, tex: 'siding' },
  wallLilac: { color: 0xc8b3ee, tex: 'siding' },
  wallSand: { color: 0xe7c48f, tex: 'siding' },
  wallRed: { color: 0xc8483f, tex: 'siding' },
  wallYellow: { color: 0xf5c84c, tex: 'siding' },
  wallWood: { color: 0xb98b5c, tex: 'wood' },
  metalLight: { color: 0xaabccb, tex: 'metal', rough: 0.6, metal: 0.25 },
  metalDark: { color: 0x4f6274, tex: 'metal', rough: 0.6, metal: 0.25 },
  containerCoral: { color: 0xe45f4b, tex: 'metal', rough: 0.65, metal: 0.15 },
  containerTeal: { color: 0x2aa3a3, tex: 'metal', rough: 0.65, metal: 0.15 },
  containerNavy: { color: 0x34527c, tex: 'metal', rough: 0.65, metal: 0.15 },
  containerGold: { color: 0xd9a33a, tex: 'metal', rough: 0.65, metal: 0.15 },
  containerCream: { color: 0xe6dcc4, tex: 'metal', rough: 0.65, metal: 0.15 },
  glass: { color: 0x27425f, rough: 0.15, metal: 0.5, emissive: 0x10263f, emissiveInt: 0.4 },
  glassLit: { color: 0xffe6a8, rough: 0.3, metal: 0.1, emissive: 0xffc95a, emissiveInt: 0.85 },
  neonPink: { color: 0xff5aa2, emissive: 0xff2a84, emissiveInt: 1.3 },
  neonCyan: { color: 0x39e6ff, emissive: 0x18c8f0, emissiveInt: 1.25 },
  neonYellow: { color: 0xffe066, emissive: 0xffc400, emissiveInt: 1.0 },
  lamp: { color: 0xfff1b8, emissive: 0xffcf6a, emissiveInt: 1.2 },
  waterPool: { color: 0x4cc9e4, rough: 0.18, metal: 0.1, emissive: 0x156d8c, emissiveInt: 0.35, transparent: true },
  soil: { color: 0x8d5d40, tex: 'plaster' },
  cropGreen: { color: 0x79c654 },
  cropGold: { color: 0xe8c85a },
  gold: { color: 0xffc247, rough: 0.35, metal: 0.5, emissive: 0x5a3a00, emissiveInt: 0.35 },
  marble: { color: 0xfaf6ea },
  black: { color: 0x202732 },
  tire: { color: 0x1c1f26, rough: 0.95 },
  carGlass: { color: 0x1f3a55, rough: 0.2, metal: 0.4 },
  carCoral: { color: 0xe8604d, rough: 0.45, metal: 0.25 },
  carTeal: { color: 0x2ba7a6, rough: 0.45, metal: 0.25 },
  carYellow: { color: 0xf2c14e, rough: 0.45, metal: 0.25 },
  carBlue: { color: 0x3f6fb5, rough: 0.45, metal: 0.25 },
};

class Builder {
  private batches = new Map<string, THREE.BufferGeometry[]>();
  private mats = new Map<string, THREE.Material>();
  private textures = new Map<TexKind, THREE.CanvasTexture>();
  private w: World;

  constructor(w: World) {
    this.w = w;
  }

  private makeTexture(kind: TexKind): THREE.CanvasTexture {
    const existing = this.textures.get(kind);
    if (existing) return existing;
    const cv = document.createElement('canvas');
    cv.width = cv.height = 128;
    const ctx = cv.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 128, 128);
    const line = (x0: number, y0: number, x1: number, y1: number, style: string, width = 2) => {
      ctx.strokeStyle = style; ctx.lineWidth = width;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    };
    if (kind === 'siding') {
      for (let y = 0; y < 128; y += 16) {
        line(0, y + 0.5, 128, y + 0.5, 'rgba(0,0,0,0.16)', 2.2);
        line(0, y + 2.5, 128, y + 2.5, 'rgba(255,255,255,0.35)', 1.4);
      }
    } else if (kind === 'wood') {
      for (let x = 0; x < 128; x += 32) {
        line(x + 0.5, 0, x + 0.5, 128, 'rgba(0,0,0,0.26)', 2.6);
        line(x + 3, 0, x + 3, 128, 'rgba(255,255,255,0.18)', 1.2);
      }
      for (let i = 0; i < 18; i++) {
        const x = (i * 37) % 128, y = (i * 53) % 128;
        line(x, y, x + 12, y + 2, 'rgba(0,0,0,0.10)', 1.2);
      }
    } else if (kind === 'roof') {
      for (let y = 0; y < 128; y += 22) {
        line(0, y + 0.5, 128, y + 0.5, 'rgba(0,0,0,0.25)', 2.6);
        line(0, y + 3, 128, y + 3, 'rgba(255,255,255,0.18)', 1.4);
        const off = (y / 22) % 2 === 0 ? 0 : 22;
        for (let x = off; x < 128; x += 44) line(x, y, x, y + 22, 'rgba(0,0,0,0.18)', 2);
      }
    } else if (kind === 'metal') {
      for (let x = 0; x < 128; x += 16) {
        const g = ctx.createLinearGradient(x, 0, x + 16, 0);
        g.addColorStop(0, 'rgba(0,0,0,0.22)');
        g.addColorStop(0.35, 'rgba(255,255,255,0.12)');
        g.addColorStop(0.7, 'rgba(255,255,255,0.22)');
        g.addColorStop(1, 'rgba(0,0,0,0.2)');
        ctx.fillStyle = g;
        ctx.fillRect(x, 0, 16, 128);
      }
    } else if (kind === 'brick') {
      for (let y = 0; y < 128; y += 20) {
        line(0, y + 0.5, 128, y + 0.5, 'rgba(0,0,0,0.2)', 2.4);
        const off = (y / 20) % 2 === 0 ? 0 : 20;
        for (let x = off; x < 128; x += 40) line(x, y, x, y + 20, 'rgba(0,0,0,0.16)', 2);
      }
    } else if (kind === 'stone') {
      let seed = 7;
      const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
      for (let i = 0; i < 26; i++) {
        const x = rnd() * 128, y = rnd() * 128, rw = 14 + rnd() * 26, rh = 9 + rnd() * 14;
        ctx.fillStyle = `rgba(${rnd() > 0.5 ? 0 : 255},${rnd() > 0.5 ? 0 : 255},${rnd() > 0.5 ? 0 : 255},${0.04 + rnd() * 0.06})`;
        ctx.beginPath();
        ctx.ellipse(x, y, rw / 2, rh / 2, rnd() * 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.14)';
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
    } else {
      for (let i = 0; i < 260; i++) {
        const v = 228 + Math.floor(((i * 97) % 27));
        ctx.fillStyle = `rgba(${v},${v},${v},0.5)`;
        ctx.fillRect((i * 41) % 128, (i * 67) % 128, 2, 2);
      }
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    const rep = kind === 'roof' || kind === 'brick' ? 2 : kind === 'siding' ? 1.6 : 2;
    tex.repeat.set(rep, rep);
    tex.anisotropy = 4;
    this.textures.set(kind, tex);
    return tex;
  }

  mat(name: string): THREE.Material {
    const existing = this.mats.get(name);
    if (existing) return existing;
    const def = MAT_DEFS[name] ?? MAT_DEFS.trimDark;
    const m = new THREE.MeshStandardMaterial({
      color: def.color,
      map: def.tex ? this.makeTexture(def.tex) : null,
      roughness: def.rough ?? 0.86,
      metalness: def.metal ?? 0,
      emissive: def.emissive ?? 0x000000,
      emissiveIntensity: def.emissiveInt ?? 0,
      transparent: def.transparent ?? false,
    });
    this.mats.set(name, m);
    return m;
  }

  private push(name: string, geo: THREE.BufferGeometry): void {
    const g = geo.index ? geo.toNonIndexed() : geo;
    let arr = this.batches.get(name);
    if (!arr) { arr = []; this.batches.set(name, arr); }
    arr.push(g);
  }

  box(name: string, cx: number, cy: number, cz: number, bw: number, bh: number, bd: number, rotY = 0, rotX = 0, rotZ = 0): void {
    const g = new THREE.BoxGeometry(bw, bh, bd);
    if (rotX) g.rotateX(rotX);
    if (rotZ) g.rotateZ(rotZ);
    if (rotY) g.rotateY(rotY);
    g.translate(cx, cy, cz);
    this.push(name, g);
  }

  /** Cylinder centered at (cx,cy,cz). */
  cylAt(name: string, cx: number, cy: number, cz: number, rTop: number, rBot: number, h: number, segs = 10, rotX = 0, rotZ = 0, rotY = 0): void {
    const g = new THREE.CylinderGeometry(rTop, rBot, h, segs, 1, false);
    if (rotX) g.rotateX(rotX);
    if (rotZ) g.rotateZ(rotZ);
    if (rotY) g.rotateY(rotY);
    g.translate(cx, cy, cz);
    this.push(name, g);
  }

  /** Cylinder with base at yBase. */
  cylBase(name: string, cx: number, yBase: number, cz: number, rTop: number, rBot: number, h: number, segs = 10): void {
    this.cylAt(name, cx, yBase + h / 2, cz, rTop, rBot, h, segs);
  }

  sphere(name: string, cx: number, cy: number, cz: number, r: number, wSeg = 10, hSeg = 8): void {
    const g = new THREE.SphereGeometry(r, wSeg, hSeg);
    g.translate(cx, cy, cz);
    this.push(name, g);
  }

  gableTriangle(f: Frame, lx: number, lyBase: number, span: number, roofH: number, name: string): void {
    const hw = span / 2;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array([
      0, 0, -hw, 0, 0, hw, 0, roofH, 0,
      0, 0, hw, 0, 0, -hw, 0, roofH, 0,
    ]);
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(12), 2));
    geo.computeVertexNormals();
    geo.rotateY(f.angle);
    const [wx, wz] = this.w.toWorld(f, lx, 0);
    geo.translate(wx, f.y + lyBase, wz);
    this.push(name, geo);
  }

  finish(): void {
    for (const [name, geos] of this.batches) {
      if (!geos.length) continue;
      const merged = mergeGeometries(geos, false);
      if (!merged) {
        console.warn('Failed to merge geometry batch', name);
        continue;
      }
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, this.mat(name));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData = { type: 'static' };
      this.w.scene.add(mesh);
      this.w.addRaycastTarget(mesh);
      for (const g of geos) g.dispose();
    }
    this.batches.clear();
  }
}

interface Ctx {
  w: World;
  b: Builder;
  pack: AssetPack;
}

// ------------------------------------------------------------------ local-frame helpers

function lbox(c: Ctx, f: Frame, mat: string, lx: number, ly: number, lz: number, bw: number, bh: number, bd: number, localRot = 0, rotX = 0, rotZ = 0): void {
  const [wx, wz] = c.w.toWorld(f, lx, lz);
  c.b.box(mat, wx, f.y + ly, wz, bw, bh, bd, f.angle + localRot * (Math.PI / 2), rotX, rotZ);
}

function lcol(c: Ctx, f: Frame, lx: number, ly: number, lz: number, bw: number, bh: number, bd: number, localRot = 0) {
  const [wx, wz] = c.w.toWorld(f, lx, lz);
  const odd = (((f.rot + localRot) % 2) + 2) % 2 === 1;
  return c.w.addBoxCol(wx, f.y + ly, wz, odd ? bd : bw, bh, odd ? bw : bd);
}

function lcyl(c: Ctx, f: Frame, mat: string, lx: number, lyBase: number, lz: number, rTop: number, rBot: number, h: number, segs = 10): void {
  const [wx, wz] = c.w.toWorld(f, lx, lz);
  c.b.cylBase(mat, wx, f.y + lyBase, wz, rTop, rBot, h, segs);
}

function lplatform(c: Ctx, f: Frame, lx: number, lz: number, bw: number, bd: number, ly: number): void {
  const [wx, wz] = c.w.toWorld(f, lx, lz);
  const odd = f.rot % 2 === 1;
  c.w.addPlatform(wx, wz, odd ? bd : bw, odd ? bw : bd, f.y + ly);
}

function lramp(
  c: Ctx, f: Frame, mat: string, nearLx: number, nearLz: number, dirLx: number, dirLz: number,
  width: number, length: number, rise: number, baseLy = 0,
): void {
  const [nx, nz] = c.w.toWorld(f, nearLx, nearLz);
  const [dx, dz] = c.w.toWorldDir(f, dirLx, dirLz);
  const cx = nx + dx * length / 2;
  const cz = nz + dz * length / 2;
  const baseY = f.y + baseLy;
  const slopeLen = Math.hypot(length, rise);
  const angle = Math.atan2(rise, length);
  const rotY = Math.atan2(dx, dz);
  // Shift the slab down by half its thickness so its top face matches the walkable ramp surface.
  c.b.box(mat, cx, baseY + rise / 2 - 0.1 * Math.cos(angle), cz, width, 0.2, slopeLen, rotY, -angle, 0);
  c.w.addRampSurf(cx, cz, dx, dz, width, length, baseY, rise);
}

function addSpot(c: Ctx, f: Frame, lx: number, lz: number, indoor: boolean, botOk: boolean, poiId: string, ly?: number): void {
  const [wx, wz] = c.w.toWorld(f, lx, lz);
  const y = ly !== undefined ? f.y + ly : indoor ? f.y : c.w.heightAt(wx, wz);
  c.w.addLootSpot(wx, y, wz, indoor, botOk, poiId);
}

function addProp(c: Ctx, modelId: string, x: number, z: number, scale: number, rotY = 0, yOverride?: number, raycast = true): THREE.Object3D | null {
  const gltf = c.pack.nature.get(modelId);
  if (!gltf) return null;
  const obj = gltf.scene.clone(true);
  obj.scale.setScalar(scale);
  obj.rotation.y = rotY;
  const y = yOverride ?? c.w.heightAt(x, z);
  obj.position.set(x, y + 0.02 * scale, z);
  obj.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      m.castShadow = true;
      m.userData = { type: 'static' };
      if (raycast) c.w.addRaycastTarget(m);
    }
  });
  c.w.scene.add(obj);
  return obj;
}

function addCrate(c: Ctx, f: Frame, lx: number, lz: number, size = 1.25, mat = 'wood'): void {
  lbox(c, f, mat, lx, size / 2, lz, size, size, size);
  const [wx, wz] = c.w.toWorld(f, lx, lz);
  c.w.addBoxCol(wx, f.y + size / 2, wz, size, size, size);
  c.w.addPlatform(wx, wz, size, size, f.y + size);
  // trim bands
  lbox(c, f, 'woodDark', lx, size * 0.82, lz, size + 0.06, 0.1, size + 0.06);
  lbox(c, f, 'woodDark', lx, size * 0.18, lz, size + 0.06, 0.1, size + 0.06);
}

// ------------------------------------------------------------------ structure types

interface HouseOpts {
  poiId: string;
  w: number;
  d: number;
  h: number;
  wall: string;
  roof: 'gable' | 'flat';
  roofMat: string;
  roofH?: number;
  trim?: string;
  doorW?: number;
  doorH?: number;
  doorX?: number;
  awning?: string;
  chimney?: boolean;
  windows?: boolean;
  flatStairs?: 'left' | 'right' | null;
  noLoot?: boolean;
  extraIndoor?: { lx: number; lz: number }[];
  deco?: 'none' | 'motel' | 'diner' | 'barn' | 'hut' | 'cabin';
  accent?: string;
  lit?: boolean;
  noFrontWindow?: boolean;
}

function house(c: Ctx, f: Frame, o: HouseOpts): void {
  const { w: world, b } = c;
  const { w, d, h } = o;
  const trim = o.trim ?? 'trimWhite';
  const doorW = o.doorW ?? 2.0;
  const doorH = o.doorH ?? 2.55;
  const doorX = o.doorX ?? 0;
  const t = 0.3;
  const glassMat = o.lit ? 'glassLit' : 'glass';

  // back + side walls
  lbox(c, f, o.wall, 0, h / 2, -d / 2, w, h, t);
  lcol(c, f, 0, h / 2, -d / 2, w, h, t);
  lbox(c, f, o.wall, -w / 2, h / 2, 0, t, h, d);
  lcol(c, f, -w / 2, h / 2, 0, t, h, d);
  lbox(c, f, o.wall, w / 2, h / 2, 0, t, h, d);
  lcol(c, f, w / 2, h / 2, 0, t, h, d);

  // front wall with a door gap
  const leftEnd = doorX - doorW / 2;
  const rightStart = doorX + doorW / 2;
  const leftW = leftEnd + w / 2;
  const rightW = w / 2 - rightStart;
  if (leftW > 0.05) {
    const cx = (-w / 2 + leftEnd) / 2;
    lbox(c, f, o.wall, cx, h / 2, d / 2, leftW, h, t);
    lcol(c, f, cx, h / 2, d / 2, leftW, h, t);
  }
  if (rightW > 0.05) {
    const cx = (rightStart + w / 2) / 2;
    lbox(c, f, o.wall, cx, h / 2, d / 2, rightW, h, t);
    lcol(c, f, cx, h / 2, d / 2, rightW, h, t);
  }
  if (h > doorH + 0.04) {
    lbox(c, f, o.wall, doorX, (doorH + h) / 2, d / 2, doorW, h - doorH, t);
    lcol(c, f, doorX, (doorH + h) / 2, d / 2, doorW, h - doorH, t);
  }

  // corner posts + top trim band
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      lbox(c, f, trim, sx * w / 2, h / 2, sz * d / 2, 0.42, h + 0.18, 0.42);
    }
  }
  lbox(c, f, trim, 0, h - 0.08, d / 2, w + 0.24, 0.34, 0.4);
  lbox(c, f, trim, 0, h - 0.08, -d / 2, w + 0.24, 0.34, 0.4);
  lbox(c, f, trim, -w / 2, h - 0.08, 0, 0.4, 0.34, d + 0.24);
  lbox(c, f, trim, w / 2, h - 0.08, 0, 0.4, 0.34, d + 0.24);

  // door frame + step + awning
  for (const sx of [-1, 1]) {
    lbox(c, f, trim, doorX + sx * (doorW / 2 + 0.1), (doorH + 0.3) / 2, d / 2, 0.24, doorH + 0.32, 0.44);
  }
  lbox(c, f, trim, doorX, doorH + 0.14, d / 2, doorW + 0.5, 0.26, 0.46);
  lbox(c, f, 'stone', doorX, 0.06, d / 2 + 0.62, doorW + 0.9, 0.14, 1.15);
  lplatform(c, f, doorX, d / 2 + 0.62, doorW + 0.9, 1.15, 0.13);
  if (o.awning) {
    lbox(c, f, o.awning, doorX, doorH + 0.52, d / 2 + 0.62, doorW + 1.2, 0.13, 1.25, 0, 0.22, 0);
  }

  // windows
  const addWindowSide = (sign: number, lz: number, ly: number, ww = 1.15, wh = 1.25) => {
    const out = w / 2;
    lbox(c, f, trim, sign * (out + 0.15), ly, lz, 0.1, wh + 0.34, ww + 0.34);
    lbox(c, f, glassMat, sign * (out + 0.21), ly, lz, 0.08, wh, ww);
    lbox(c, f, trim, sign * (out + 0.26), ly, lz, 0.05, wh, 0.08);
    lbox(c, f, trim, sign * (out + 0.26), ly, lz, 0.05, 0.08, ww);
    lbox(c, f, trim, sign * (out + 0.22), ly - wh / 2 - 0.12, lz, 0.28, 0.12, ww + 0.52);
  };
  const addWindowFace = (sign: number, lx: number, ly: number, ww = 1.15, wh = 1.25) => {
    const out = d / 2;
    lbox(c, f, trim, lx, ly, sign * (out + 0.15), ww + 0.34, wh + 0.34, 0.1);
    lbox(c, f, glassMat, lx, ly, sign * (out + 0.21), ww, wh, 0.08);
    lbox(c, f, trim, lx, ly, sign * (out + 0.26), 0.08, wh, 0.05);
    lbox(c, f, trim, lx, ly, sign * (out + 0.26), ww, 0.08, 0.05);
    lbox(c, f, trim, lx, ly - wh / 2 - 0.12, sign * (out + 0.22), ww + 0.52, 0.12, 0.28);
  };
  if (o.windows !== false) {
    const wh = Math.min(1.25, Math.max(0.7, h - 1.7));
    const ly = h * 0.56;
    if (d >= 5) {
      addWindowSide(-1, 0, ly, 1.1, wh);
      addWindowSide(1, 0, ly, 1.1, wh);
    }
    if (w >= 7.2) {
      addWindowFace(-1, 0, ly, 1.2, wh);
    }
    if (!o.noFrontWindow && w >= 9.5) {
      for (const lx of [-w / 2 + 2.1, w / 2 - 2.1]) {
        if (Math.abs(lx - doorX) > doorW / 2 + 1.05) addWindowFace(1, lx, ly, 1.15, wh);
      }
    }
  }

  // style extras
  if (o.deco === 'motel') {
    for (const lx of [-6.1, 6.1]) {
      if (Math.abs(lx - doorX) < doorW / 2 + 0.9) continue;
      lbox(c, f, trim, lx, 1.16, d / 2 + 0.15, 1.32, 2.3, 0.08);
      lbox(c, f, 'roofTeal', lx, 1.1, d / 2 + 0.22, 1.08, 2.06, 0.08);
      lbox(c, f, 'gold', lx, 1.95, d / 2 + 0.28, 0.5, 0.16, 0.04);
    }
    lbox(c, f, 'neonCyan', 0, h - 0.28, d / 2 + 0.24, w - 1.0, 0.12, 0.08);
    lbox(c, f, 'roofRed', 0, h - 0.62, d / 2 + 0.46, w + 0.7, 0.14, 0.95, 0, 0.18, 0);
  } else if (o.deco === 'diner') {
    lbox(c, f, o.accent ?? 'neonPink', 0, h - 0.5, d / 2 + 0.16, w - 0.4, 0.2, 0.07);
    lbox(c, f, 'neonCyan', 0, h - 0.78, d / 2 + 0.16, w - 0.4, 0.1, 0.07);
    lbox(c, f, 'glassLit', -w / 2 + 1.5, 1.9, d / 2 + 0.16, 1.45, 1.3, 0.08);
    lbox(c, f, 'glassLit', w / 2 - 1.5, 1.9, d / 2 + 0.16, 1.45, 1.3, 0.08);
  } else if (o.deco === 'barn') {
    const segs: [number, number][] = [];
    if (leftW > 0.6) segs.push([(-w / 2 + leftEnd) / 2, leftW]);
    if (rightW > 0.6) segs.push([(rightStart + w / 2) / 2, rightW]);
    for (const [cx, sw] of segs) {
      const len = Math.hypot(sw - 0.35, doorH - 0.6);
      const ang = Math.atan2(sw - 0.35, doorH - 0.6);
      lbox(c, f, trim, cx, doorH / 2 + 0.2, d / 2 + 0.19, 0.2, len, 0.08, 0, 0, ang);
      lbox(c, f, trim, cx, doorH / 2 + 0.2, d / 2 + 0.19, 0.2, len, 0.08, 0, 0, -ang);
    }
    lbox(c, f, trim, 0, doorH + 0.32, d / 2 + 0.22, doorW + 0.5, 0.3, 0.12);
  } else if (o.deco === 'hut') {
    lbox(c, f, 'woodDark', 0, 1.05, d / 2 + 0.19, 0.16, 2.1, 0.1);
  }

  // interior counter
  if (!o.noLoot) {
    const cw = Math.min(3.2, w * 0.34);
    lbox(c, f, 'woodDark', -w * 0.14, 0.5, -d / 2 + 0.95, cw, 1.0, 0.68);
    lbox(c, f, trim, -w * 0.14, 1.03, -d / 2 + 0.95, cw + 0.12, 0.08, 0.8);
    lcol(c, f, -w * 0.14, 0.5, -d / 2 + 0.95, cw, 1.0, 0.68);
  }

  // roof
  if (o.roof === 'flat') {
    lbox(c, f, o.roofMat, 0, h + 0.14, 0, w + 0.8, 0.28, d + 0.8);
    // low parapet lip
    const lipY = h + 0.28 + 0.09;
    lbox(c, f, o.roofMat, 0, lipY, d / 2 + 0.33, w + 0.8, 0.18, 0.14);
    lbox(c, f, o.roofMat, 0, lipY, -d / 2 - 0.33, w + 0.8, 0.18, 0.14);
    lbox(c, f, o.roofMat, w / 2 + 0.33, lipY, 0, 0.14, 0.18, d + 0.8);
    lbox(c, f, o.roofMat, -w / 2 - 0.33, lipY, 0, 0.14, 0.18, d + 0.8);
    lplatform(c, f, 0, 0, w + 0.8, d + 0.8, h + 0.28);
    if (o.flatStairs) {
      const sign = o.flatStairs === 'right' ? 1 : -1;
      const run = 4.3 + (h - 3.2) * 0.35;
      lramp(c, f, o.roofMat, sign * (w / 2 + 0.3 + run), 0, -sign, 0, 2.25, run, h + 0.28);
      const [sx, sz] = world.toWorld(f, sign * (w / 2 + 0.3 + run / 2), 0);
      world.addExclusion(sx, sz, 3.3);
    }
  } else {
    const roofH = o.roofH ?? Math.min(2.6, 0.9 + d * 0.25);
    const ov = 0.55;
    const halfSpan = d / 2 + ov;
    const angle = Math.atan2(roofH, d / 2);
    const slopeLen = Math.hypot(halfSpan, roofH) + 0.12;
    const rw = w + 1.0;
    lbox(c, f, o.roofMat, 0, h + roofH / 2 + 0.07, halfSpan / 2, rw, 0.24, slopeLen, 0, angle, 0);
    lbox(c, f, o.roofMat, 0, h + roofH / 2 + 0.07, -halfSpan / 2, rw, 0.24, slopeLen, 0, -angle, 0);
    lbox(c, f, o.roofMat, 0, h + roofH + 0.08, 0, rw + 0.06, 0.24, 0.5);
    b.gableTriangle(f, -w / 2, h - 0.02, d + 0.05, roofH, o.wall);
    b.gableTriangle(f, w / 2, h - 0.02, d + 0.05, roofH, o.wall);
    if (o.chimney) {
      lbox(c, f, 'stoneDark', w * 0.22, h + roofH * 0.7, -d * 0.16, 0.9, roofH * 1.35 + 0.9, 0.9);
      lbox(c, f, 'stone', w * 0.22, h + roofH * 1.35 + 0.42, -d * 0.16, 1.1, 0.18, 1.1);
    }
  }

  // loot spots + exclusion
  const [cxw, czw] = world.toWorld(f, 0, 0);
  world.addExclusion(cxw, czw, Math.max(w, d) * 0.6 + 2.3);
  if (!o.noLoot) {
    addSpot(c, f, 0, 0.4, true, false, o.poiId);
    for (const e of o.extraIndoor ?? []) addSpot(c, f, e.lx, e.lz, true, false, o.poiId);
    addSpot(c, f, doorX, d / 2 + 3.6, false, true, o.poiId);
  }
}

// ------------------------------------------------------------------ special structures

function fountain(c: Ctx, f: Frame): void {
  const { w } = c;
  lcyl(c, f, 'stoneDark', 0, 0, 0, 3.55, 3.72, 0.24, 18);
  lcyl(c, f, 'stone', 0, 0.1, 0, 3.15, 3.32, 0.9, 18);
  lcyl(c, f, 'stoneDark', 0, 0.99, 0, 3.1, 3.14, 0.1, 18);
  lcyl(c, f, 'waterPool', 0, 0.88, 0, 2.78, 2.78, 0.06, 18);
  lcyl(c, f, 'stone', 0, 0.96, 0, 0.44, 0.66, 2.15, 10);
  lcyl(c, f, 'stone', 0, 2.95, 0, 1.1, 0.5, 0.44, 12);
  lcyl(c, f, 'waterPool', 0, 3.28, 0, 0.98, 0.98, 0.06, 12);
  lcyl(c, f, 'stone', 0, 3.34, 0, 0.18, 0.34, 0.55, 8);
  lcyl(c, f, 'gold', 0, 3.99, 0, 0.02, 0.34, 0.72, 8);
  const [wx, wz] = w.toWorld(f, 0, 0);
  w.addCircleCol(wx, wz, 3.5, f.y - 1, f.y + 1.05);
  w.addExclusion(wx, wz, 7.5);
}

function clockTower(c: Ctx, f: Frame, lx: number, lz: number, baseLy: number): void {
  const { w, b } = c;
  const s = 3.8, th = 5.4;
  lbox(c, f, 'wallCream', lx, baseLy + th / 2, lz, s, th, s);
  lcol(c, f, lx, baseLy + th / 2, lz, s, th, s);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    lbox(c, f, 'trimWhite', lx + sx * s / 2, baseLy + th / 2, lz + sz * s / 2, 0.34, th + 0.1, 0.34);
  }
  lbox(c, f, 'trimWhite', lx, baseLy + th - 0.1, lz, s + 0.3, 0.32, s + 0.3);
  lbox(c, f, 'trimWhite', lx, baseLy + th + 0.12, lz, s + 0.5, 0.2, s + 0.5);
  // clock faces on front and back
  for (const side of [1, -1]) {
    const [wx, wz] = w.toWorld(f, lx, lz + side * (s / 2 + 0.06));
    const ringFront = f.y + baseLy + th * 0.66;
    b.cylAt('trimDark', wx, ringFront, wz, 1.22, 1.22, 0.16, 18, Math.PI / 2, 0, f.angle);
    const [fx, fz] = w.toWorld(f, lx, lz + side * (s / 2 + 0.17));
    b.cylAt('marble', fx, ringFront, fz, 1.02, 1.02, 0.12, 18, Math.PI / 2, 0, f.angle);
    // hands (only on the front face)
    if (side === 1) {
      lbox(c, f, 'trimDark', lx, baseLy + th * 0.66 + 0.22, lz + s / 2 + 0.25, 0.11, 0.82, 0.05);
      lbox(c, f, 'trimDark', lx + 0.22, baseLy + th * 0.66, lz + s / 2 + 0.25, 0.6, 0.11, 0.05);
    }
  }
  // pyramid roof cap
  const [rx, rz] = w.toWorld(f, lx, lz);
  b.cylAt('roofRed', rx, f.y + baseLy + th + 0.22 + 1.35, rz, 0.03, s * 0.82, 2.7, 4, 0, 0, f.angle + Math.PI / 4);
  b.cylAt('gold', rx, f.y + baseLy + th + 2.9 + 0.5, rz, 0.03, 0.24, 0.8, 8);
  // little lamp display on front
  lbox(c, f, 'glassLit', lx, baseLy + th - 0.62, lz + s / 2 + 0.03, s * 0.5, 0.55, 0.12);
}

function lighthouse(c: Ctx, f: Frame, poiId: string): void {
  const { w, b } = c;
  const [wx, wz] = w.toWorld(f, 0, 0);
  lcyl(c, f, 'stone', 0, 0, 0, 3.7, 3.9, 1.1, 16);
  // main tapered body
  b.cylBase('trimWhite', wx, f.y + 1.1, wz, 2.1, 2.95, 9.6, 16);
  // red bands following the taper
  b.cylBase('roofRed', wx, f.y + 3.5, wz, 2.5, 2.66, 1.5, 16);
  b.cylBase('roofRed', wx, f.y + 7.1, wz, 2.25, 2.37, 1.5, 16);
  // gallery + lamp
  b.cylBase('stoneDark', wx, f.y + 10.7, wz, 2.9, 2.7, 0.32, 16);
  b.cylBase('glassLit', wx, f.y + 11.02, wz, 1.55, 1.6, 2.2, 12);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    b.box('metalDark', wx + Math.cos(a) * 1.62, f.y + 12.12, wz + Math.sin(a) * 1.62, 0.14, 2.25, 0.14);
  }
  b.cylAt('roofRed', wx, f.y + 13.22 + 0.8, wz, 0.03, 2.1, 1.6, 12);
  b.sphere('gold', wx, f.y + 14.95, wz, 0.28, 8, 6);
  // door
  const [dx, dz] = w.toWorld(f, 0, 2.9);
  c.b.box('woodDark', dx, f.y + 1.35, dz, 1.3, 2.3, 0.3, f.angle);
  w.addCircleCol(wx, wz, 3.55, f.y - 1, f.y + 12);
  w.addExclusion(wx, wz, 7.8);
  addSpot(c, f, 0, 6.2, false, true, poiId);
}

function windmill(c: Ctx, f: Frame, poiId: string): void {
  const { w, b } = c;
  const [wx, wz] = w.toWorld(f, 0, 0);
  lcyl(c, f, 'stone', 0, 0, 0, 2.4, 2.6, 0.9, 12);
  b.cylBase('trimWhite', wx, f.y + 0.9, wz, 1.5, 2.15, 7.3, 12);
  for (const yy of [1.1, 4.4, 8.0]) {
    const r = 2.15 - ((yy - 0.9) / 7.3) * 0.65;
    b.cylBase('woodDark', wx, f.y + yy, wz, r + 0.06, r + 0.08, 0.26, 12);
  }
  b.cylAt('roofRed', wx, f.y + 8.2 + 0.75, wz, 0.04, 1.95, 1.6, 12);
  // door
  const [dx, dz] = w.toWorld(f, 0, 2.08);
  b.box('woodDark', dx, f.y + 1.25, dz, 1.1, 2.15, 0.26, f.angle);
  w.addCircleCol(wx, wz, 2.45, f.y - 1, f.y + 8);
  w.addExclusion(wx, wz, 5.2);
  addSpot(c, f, 0, 4.3, false, true, poiId);

  // rotating blades
  const [hx, hz] = w.toWorld(f, 0, 2.05);
  const group = new THREE.Group();
  group.position.set(hx, f.y + 8.15, hz);
  group.rotation.y = f.angle;
  const matHub = new THREE.MeshStandardMaterial({ color: 0x5b4130, roughness: 0.8 });
  const matSail = new THREE.MeshStandardMaterial({ color: 0xf7f1e4, roughness: 0.85 });
  const matSail2 = new THREE.MeshStandardMaterial({ color: 0xc9553d, roughness: 0.85 });
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.7, 10), matHub);
  hub.rotation.x = Math.PI / 2;
  group.add(hub);
  for (let i = 0; i < 4; i++) {
    const arm = new THREE.Group();
    arm.rotation.z = (i * Math.PI) / 2;
    const spar = new THREE.Mesh(new THREE.BoxGeometry(0.15, 3.9, 0.12), matHub);
    spar.position.y = 1.95;
    const sail = new THREE.Mesh(new THREE.BoxGeometry(0.78, 2.7, 0.07), i % 2 === 0 ? matSail : matSail2);
    sail.position.set(0.36, 2.25, 0.02);
    for (const barY of [1.05, 1.95, 2.85, 3.65]) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.06, 0.08), matHub);
      bar.position.set(0.36, barY, 0.05);
      arm.add(bar);
    }
    arm.add(spar, sail);
    arm.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.castShadow = true; });
    group.add(arm);
  }
  w.scene.add(group);
  w.registerWindmill(group, 0.55);
}

function waterTower(c: Ctx, f: Frame): void {
  const { w } = c;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    lbox(c, f, 'metalDark', sx * 1.9, 4, sz * 1.9, 0.34, 8, 0.34);
  }
  for (const yy of [2.8, 5.6]) {
    lbox(c, f, 'metalDark', 0, yy, 1.9, 3.9, 0.16, 0.16);
    lbox(c, f, 'metalDark', 0, yy, -1.9, 3.9, 0.16, 0.16);
    lbox(c, f, 'metalDark', 1.9, yy, 0, 0.16, 0.16, 3.9);
    lbox(c, f, 'metalDark', -1.9, yy, 0, 0.16, 0.16, 3.9);
  }
  lbox(c, f, 'metalDark', 0, 4.2, 1.9, 0.15, 4.6, 0.15, 0, 0, 0.7);
  lbox(c, f, 'metalDark', 0, 4.2, -1.9, 0.15, 4.6, 0.15, 0, 0, -0.7);
  lcyl(c, f, 'stoneDark', 0, 7.7, 0, 3.15, 1.9, 0.8, 14);
  lcyl(c, f, 'metalLight', 0, 8.2, 0, 3.1, 3.1, 4.2, 16);
  lcyl(c, f, 'metalDark', 0, 8.9, 0, 3.17, 3.17, 0.26, 16);
  lcyl(c, f, 'metalDark', 0, 11.5, 0, 3.17, 3.17, 0.26, 16);
  lcyl(c, f, 'roofRed', 0, 12.4, 0, 0.03, 3.45, 1.7, 14);
  lcyl(c, f, 'gold', 0, 14.1, 0, 0.03, 0.25, 0.6, 8);
  const [wx, wz] = w.toWorld(f, 0, 0);
  lcol(c, f, 0, 4, 0, 4.2, 8, 4.2);
  w.addExclusion(wx, wz, 6.6);
}

function container(c: Ctx, f: Frame, matName: string, level = 0, poiId?: string): void {
  const { w } = c;
  const base = level * 2.6;
  lbox(c, f, matName, 0, base + 1.3, 0, 6.0, 2.5, 2.45);
  lbox(c, f, 'metalDark', 0, base + 0.12, 0, 6.12, 0.22, 2.57);
  lbox(c, f, 'metalDark', 0, base + 2.47, 0, 6.12, 0.22, 2.57);
  for (const sx of [-1, 1]) lbox(c, f, 'metalDark', sx * 2.94, base + 1.3, 0, 0.2, 2.5, 2.54);
  // door bars at front
  for (const lx of [-0.55, 0.55]) lbox(c, f, 'metalDark', lx, base + 1.3, 1.26, 0.09, 2.15, 0.07);
  lcol(c, f, 0, base + 1.25, 0, 6.0, 2.5, 2.5);
  const [wx, wz] = w.toWorld(f, 0, 0);
  const odd = f.rot % 2 === 1;
  w.addPlatform(wx, wz, odd ? 2.5 : 6.0, odd ? 6.0 : 2.5, f.y + base + 2.6);
  if (level === 0) {
    w.addExclusion(wx, wz, 5.2);
    if (poiId) addSpot(c, f, 0, 2.9, false, true, poiId);
  }
}

function buildCar(c: Ctx, x: number, z: number, rot: number, bodyMat: string, poiId: string): void {
  const { w, b } = c;
  const f = w.frame(x, z, rot);
  const odd = f.rot % 2 === 1;
  const [wx, wz] = w.toWorld(f, 0, 0);
  const group = new THREE.Group();
  group.position.set(wx, f.y, wz);
  group.rotation.y = f.angle;
  const addPart = (mat: string, cx: number, cy: number, cz: number, bw: number, bh: number, bd: number, rotX = 0, rotZ = 0) => {
    const g = new THREE.BoxGeometry(bw, bh, bd);
    if (rotX) g.rotateX(rotX);
    if (rotZ) g.rotateZ(rotZ);
    const mesh = new THREE.Mesh(g, b.mat(mat));
    mesh.position.set(cx, cy, cz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  };
  addPart(bodyMat, 0, 0.72, 0, 1.9, 0.68, 4.15);
  addPart(bodyMat, 0, 1.22, -0.25, 1.68, 0.62, 2.05);
  addPart('carGlass', 0, 1.25, 0.8, 1.56, 0.46, 0.1, -0.35, 0);
  addPart('carGlass', 0, 1.25, -1.3, 1.56, 0.46, 0.1, 0.35, 0);
  addPart('carGlass', 0.85, 1.26, -0.25, 0.07, 0.42, 1.55);
  addPart('carGlass', -0.85, 1.26, -0.25, 0.07, 0.42, 1.55);
  addPart('metalDark', 0, 0.5, 2.1, 1.95, 0.22, 0.16);
  addPart('metalDark', 0, 0.5, -2.1, 1.95, 0.22, 0.16);
  addPart('lamp', 0.62, 0.78, 2.1, 0.38, 0.2, 0.06);
  addPart('lamp', -0.62, 0.78, 2.1, 0.38, 0.2, 0.06);
  // wheels
  const wheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.26, 12);
  wheelGeo.rotateZ(Math.PI / 2);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const wheel = new THREE.Mesh(wheelGeo, b.mat('tire'));
    wheel.position.set(sx * 0.95, 0.4, sz * 1.32);
    wheel.castShadow = true;
    group.add(wheel);
  }
  const col = w.addBoxCol(wx, f.y + 0.9, wz, odd ? 4.3 : 2.05, 1.75, odd ? 2.05 : 4.3);
  const platform = w.addPlatform(wx, wz, odd ? 2.05 : 4.3, odd ? 4.3 : 2.05, f.y + 1.56);
  w.createCar(group, col, platform, wx, f.y, wz);
  w.addExclusion(wx, wz, 3.6);
  void poiId;
}

function pier(c: Ctx, f: Frame, poiId: string): void {
  const { w, b } = c;
  const deckLy = 0.42;
  const deckY = f.y + deckLy;
  const zStart = 15, zEnd = 43.5;
  const len = zEnd - zStart;
  const zc = (zStart + zEnd) / 2;
  lbox(c, f, 'wood', 0, deckLy - 0.12, zc, 4.8, 0.24, len);
  lbox(c, f, 'woodDark', -2.42, deckLy - 0.12, zc, 0.18, 0.32, len);
  lbox(c, f, 'woodDark', 2.42, deckLy - 0.12, zc, 0.18, 0.32, len);
  lplatform(c, f, 0, zc, 4.8, len, deckLy);
  lramp(c, f, 'wood', 0, 11.0, 0, 1, 4.8, 4.0, deckLy);
  // posts
  for (let z = zStart + 0.5; z <= zEnd; z += 4.2) {
    for (const lx of [-2.1, 2.1]) {
      const [wx, wz] = w.toWorld(f, lx, z);
      const top = deckY - 0.2;
      const bottom = -3.6;
      b.cylAt('woodDark', wx, (top + bottom) / 2, wz, 0.16, 0.19, top - bottom, 6);
    }
  }
  // railings (visual only)
  for (const lx of [-2.32, 2.32]) {
    for (let z = zStart + 0.5; z <= zEnd; z += 2.8) {
      lbox(c, f, 'woodDark', lx, deckLy + 0.5, z, 0.12, 1.0, 0.12);
    }
    lbox(c, f, 'woodDark', lx, deckLy + 0.98, zc, 0.11, 0.11, len);
    lbox(c, f, 'woodDark', lx, deckLy + 0.55, zc, 0.08, 0.08, len);
  }
  // end crate + spots
  const [ex, ez] = w.toWorld(f, 0, zEnd - 3.0);
  w.addLootSpot(ex, deckY, ez, false, true, poiId);
  const [mx, mz] = w.toWorld(f, 0, zStart + 8);
  w.addLootSpot(mx, deckY, mz, false, false, poiId);
  const [px, pz] = w.toWorld(f, 0, zStart - 1.5);
  w.addExclusion(px, pz, 5.5);
  // crates sitting on the deck
  for (const [lx, lz, s] of [[-1.55, zEnd - 1.9, 1.1], [-1.55, zEnd - 3.15, 0.9]] as [number, number, number][]) {
    lbox(c, f, 'wood', lx, deckLy + s / 2, lz, s, s, s);
    lbox(c, f, 'woodDark', lx, deckLy + s * 0.82, lz, s + 0.06, 0.1, s + 0.06);
    lbox(c, f, 'woodDark', lx, deckLy + s * 0.18, lz, s + 0.06, 0.1, s + 0.06);
    lcol(c, f, lx, deckLy + s / 2, lz, s, s, s);
    lplatform(c, f, lx, lz, s, s, deckLy + s);
  }
}

function watchtower(c: Ctx, f: Frame, poiId: string, height = 5.2): void {
  const { w, b } = c;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    lbox(c, f, 'woodDark', sx * 1.7, height / 2, sz * 1.7, 0.3, height, 0.3);
    lcol(c, f, sx * 1.7, height / 2, sz * 1.7, 0.34, height, 0.34);
  }
  for (const yy of [1.4, 3.2]) {
    lbox(c, f, 'woodDark', 0, yy, 1.7, 3.5, 0.14, 0.14);
    lbox(c, f, 'woodDark', 0, yy, -1.7, 3.5, 0.14, 0.14);
    lbox(c, f, 'woodDark', 1.7, yy, 0, 0.14, 0.14, 3.5);
    lbox(c, f, 'woodDark', -1.7, yy, 0, 0.14, 0.14, 3.5);
  }
  lbox(c, f, 'woodDark', 0, 2.4, 1.7, 0.13, 4.0, 0.13, 0, 0, 0.68);
  lbox(c, f, 'woodDark', 0, 2.4, -1.7, 0.13, 4.0, 0.13, 0, 0, -0.68);
  // deck
  lbox(c, f, 'wood', 0, height + 0.06, 0, 4.4, 0.26, 4.4);
  const topLy = height + 0.19;
  lplatform(c, f, 0, 0, 4.4, 4.4, topLy);
  // Railings on the back (-Z) and +X sides only; the -X side stays open for the ramp entry.
  for (const lx of [-2.05, -0.7, 0.7, 2.05]) lbox(c, f, 'woodDark', lx, height + 0.65, -2.05, 0.12, 1.0, 0.12);
  lbox(c, f, 'woodDark', 0, height + 1.1, -2.05, 4.2, 0.12, 0.12);
  lbox(c, f, 'woodDark', 0, height + 0.65, -2.05, 4.2, 0.09, 0.09);
  for (const lz of [-2.05, -0.7, 0.7, 2.05]) lbox(c, f, 'woodDark', 2.05, height + 0.65, lz, 0.12, 1.0, 0.12);
  lbox(c, f, 'woodDark', 2.05, height + 1.1, 0, 0.12, 0.12, 4.2);
  lbox(c, f, 'woodDark', 2.05, height + 0.65, 0, 0.09, 0.09, 4.2);
  // roof poles + pyramid roof
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    lbox(c, f, 'woodDark', sx * 1.9, height + 1.95, sz * 1.9, 0.16, 3.3, 0.16);
  }
  const [wx, wz] = w.toWorld(f, 0, 0);
  b.cylAt('roofRed', wx, f.y + height + 3.6 + 0.85, wz, 0.03, 3.5, 1.7, 4, 0, 0, f.angle + Math.PI / 4);
  b.cylAt('roofSlate', wx, f.y + height + 3.6 + 0.86, wz, 0.02, 3.45, 1.55, 4, 0, 0, f.angle + Math.PI / 4 + 0.08);
  // ramp from local -X
  lramp(c, f, 'wood', -6.6, 0, 1, 0, 2.2, 4.4, topLy);
  w.addExclusion(wx, wz, 5.6);
  const [rx, rz] = w.toWorld(f, -4.5, 0);
  w.addExclusion(rx, rz, 4.0);
  // loot
  addSpot(c, f, 0, 0.2, false, true, poiId);
  addSpot(c, f, 0.4, -0.6, false, false, poiId, topLy);
}

function gasCanopy(c: Ctx, f: Frame, poiId: string): void {
  const { w } = c;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    lbox(c, f, 'trimWhite', sx * 3.1, 2.2, sz * 2.3, 0.36, 4.4, 0.36);
    lcol(c, f, sx * 3.1, 2.2, sz * 2.3, 0.4, 4.4, 0.4);
  }
  lbox(c, f, 'trimWhite', 0, 4.55, 0, 8.4, 0.4, 6.6);
  lbox(c, f, 'roofRed', 0, 4.82, 0, 8.7, 0.2, 6.9);
  lbox(c, f, 'neonCyan', 0, 4.74, 3.36, 7.8, 0.14, 0.08);
  lbox(c, f, 'neonYellow', 0, 4.74, -3.36, 7.8, 0.14, 0.08);
  for (const lx of [-1.4, 1.4]) {
    lbox(c, f, 'containerCoral', lx, 0.75, 0, 0.9, 1.5, 0.58);
    lbox(c, f, 'trimWhite', lx, 0.8, 0.3, 0.62, 0.5, 0.06);
    lbox(c, f, 'black', lx, 1.68, 0, 0.98, 0.18, 0.66);
    lbox(c, f, 'black', lx, 0.58, 0, 1.15, 0.2, 0.9);
    lcol(c, f, lx, 0.85, 0, 1.05, 1.7, 0.85);
  }
  lplatform(c, f, 0, 0, 8.7, 6.9, 4.92);
  const [wx, wz] = w.toWorld(f, 0, 0);
  w.addExclusion(wx, wz, 7.0);
  addSpot(c, f, 0, 2.9, false, true, poiId);
}

// ------------------------------------------------------------------ signs

function signBoard(c: Ctx, x: number, z: number, rotY: number, text: string, accent: string, sub?: string): void {
  const { w, b } = c;
  const y = w.heightAt(x, z);
  const cv = document.createElement('canvas');
  cv.width = 512; cv.height = 150;
  const ctx = cv.getContext('2d')!;
  ctx.fillStyle = '#14213b';
  ctx.fillRect(0, 0, 512, 150);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 10;
  ctx.strokeRect(9, 9, 494, 132);
  ctx.fillStyle = accent;
  ctx.font = '78px Bangers, Impact, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text.toUpperCase(), 256, sub ? 62 : 78);
  if (sub) {
    ctx.fillStyle = '#f7f1e4';
    ctx.font = '600 22px Rubik, sans-serif';
    ctx.fillText(sub.toUpperCase(), 256, 118);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.7, side: THREE.DoubleSide, emissive: 0x1a2740, emissiveIntensity: 0.35 });
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 1.52), mat);
  plane.position.set(x, y + 3.35, z);
  plane.rotation.y = rotY;
  plane.castShadow = true;
  plane.userData = { type: 'static' };
  w.scene.add(plane);
  w.addRaycastTarget(plane);
  // posts as merged boxes
  const rx = Math.cos(rotY), rz = -Math.sin(rotY);
  b.box('woodDark', x - rx * 2.0, y + 1.55, z - rz * 2.0, 0.24, 3.3, 0.24, rotY);
  b.box('woodDark', x + rx * 2.0, y + 1.55, z + rz * 2.0, 0.24, 3.3, 0.24, rotY);
  w.addExclusion(x, z, 3.4);
}

// ------------------------------------------------------------------ POIs

function harbor(c: Ctx): void {
  const Y = 5.2, PZ = -35;
  fountain(c, c.w.frame(0, PZ, 0, Y));
  const th = c.w.frame(0, -56, 0, Y);
  house(c, th, {
    poiId: 'harbor', w: 15, d: 9.5, h: 5.4, wall: 'wallCream', roof: 'flat', roofMat: 'roofRed',
    trim: 'trimWhite', doorW: 2.8, flatStairs: 'right', lit: true, awning: 'roofRed', windows: true,
  });
  clockTower(c, th, 0, -1.0, 5.68);
  // roof top planter boxes / vents
  lbox(c, th, 'metalLight', 4.8, 5.68 + 0.45, -2.5, 1.2, 0.9, 1.2);
  lbox(c, th, 'metalDark', 4.8, 5.68 + 0.95, -2.5, 1.4, 0.14, 1.4);
  lbox(c, th, 'metalLight', -4.8, 5.68 + 0.45, -2.5, 1.2, 0.9, 1.2);
  lbox(c, th, 'metalDark', -4.8, 5.68 + 0.95, -2.5, 1.4, 0.14, 1.4);

  house(c, c.w.frame(-18.5, -46, 1, Y), {
    poiId: 'harbor', w: 8.6, d: 7, h: 3.8, wall: 'wallCoral', roof: 'gable', roofMat: 'roofSlate',
    trim: 'trimWhite', deco: 'barn', chimney: true, awning: 'roofGold',
  });
  house(c, c.w.frame(18.5, -46, 3, Y), {
    poiId: 'harbor', w: 8.6, d: 7, h: 3.8, wall: 'wallSky', roof: 'gable', roofMat: 'roofTeal',
    trim: 'trimWhite', chimney: true,
  });
  house(c, c.w.frame(-18.5, -27, 1, Y), {
    poiId: 'harbor', w: 9.4, d: 7.4, h: 4.3, wall: 'wallLemon', roof: 'flat', roofMat: 'roofRed',
    trim: 'trimWhite', doorW: 2.2, flatStairs: 'left', awning: 'roofRed', lit: true,
  });
  house(c, c.w.frame(18.5, -27, 3, Y), {
    poiId: 'harbor', w: 9.4, d: 7.4, h: 4.3, wall: 'wallMint', roof: 'flat', roofMat: 'roofSlate',
    trim: 'trimWhite', doorW: 2.2, flatStairs: null, awning: 'neonCyan', windows: true,
  });
  house(c, c.w.frame(-19.5, -37.5, 1, Y), {
    poiId: 'harbor', w: 8.0, d: 6.4, h: 3.7, wall: 'wallRose', roof: 'gable', roofMat: 'roofRed',
    trim: 'trimWhite', roofH: 2.0, awning: 'roofRed',
  });
  house(c, c.w.frame(19.5, -37.5, 3, Y), {
    poiId: 'harbor', w: 8.0, d: 6.4, h: 3.7, wall: 'wallLilac', roof: 'gable', roofMat: 'roofBrown',
    trim: 'trimWhite', roofH: 2.0, chimney: true,
  });
  // little plaza flourishes
  const fp = c.w.frame(0, -35, 0, Y);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    lbox(c, fp, 'stone', sx * 7.2, 0.3, sz * 7.2, 1.3, 0.6, 1.3);
    lbox(c, fp, 'cropGreen', sx * 7.2, 0.85, sz * 7.2, 1.0, 0.5, 1.0);
    lbox(c, fp, 'cropGold', sx * 7.2, 1.15, sz * 7.2, 0.5, 0.16, 0.5);
    lcol(c, fp, sx * 7.2, 0.35, sz * 7.2, 1.3, 0.7, 1.3);
  }
  addCrate(c, c.w.frame(-25.5, -21.5, 1, Y), 0, 0, 1.3);
  addCrate(c, c.w.frame(25.5, -19.5, 3, Y), 0, 0, 1.3);
  addCrate(c, c.w.frame(25.5, -19.5, 3, Y), 1.5, 0.4, 1.0);
  addSpot(c, fp, 0, 9.5, false, true, 'harbor');
  signBoard(c, 6.2, -8.5, Math.PI, 'Harbor Heights', '#ffd166', 'Hilltop town');
}

function maple(c: Ctx): void {
  const Y = 3.2;
  const barnF = c.w.frame(-134, 6, 0, Y);
  house(c, barnF, {
    poiId: 'maple', w: 13, d: 10, h: 4.8, wall: 'wallRed', roof: 'gable', roofMat: 'roofSlate',
    trim: 'trimWhite', roofH: 2.9, doorW: 3.6, doorH: 3.35, deco: 'barn', awning: undefined, windows: false,
  });
  // hay bales + crates near barn
  for (const [lx, lz] of [[-8.2, 7.0], [-6.8, 7.6], [8.4, 2.5]] as [number, number][]) {
    const [wx, wz] = c.w.toWorld(barnF, lx, lz);
    const y = c.w.heightAt(wx, wz);
    c.b.cylAt('cropGold', wx, y + 0.55, wz, 0.62, 0.62, 1.1, 12, Math.PI / 2, 0, 0);
    c.w.addCircleCol(wx, wz, 0.7, y - 1, y + 1.2);
    c.w.addPlatform(wx, wz, 1.3, 1.2, y + 1.12);
  }
  house(c, c.w.frame(-110, 2, 0, Y), {
    poiId: 'maple', w: 9.2, d: 7.2, h: 3.4, wall: 'wallLemon', roof: 'gable', roofMat: 'roofRed',
    trim: 'trimWhite', chimney: true, awning: 'roofRed', lit: true,
  });
  windmill(c, c.w.frame(-124, 23, 0, Y), 'maple');

  // silo
  const siloF = c.w.frame(-141, 17, 0, Y);
  const [sx, sz] = c.w.toWorld(siloF, 0, 0);
  lcyl(c, siloF, 'stoneDark', 0, 0, 0, 2.65, 2.75, 0.8, 14);
  lcyl(c, siloF, 'trimWhite', 0, 0.8, 0, 2.35, 2.5, 7.4, 14);
  for (const yy of [1.1, 4.3, 7.6]) lcyl(c, siloF, 'metalDark', 0, yy, 0, 2.54, 2.58, 0.22, 14);
  lcyl(c, siloF, 'roofSlate', 0, 8.2, 0, 0.05, 2.7, 1.8, 14);
  c.w.addCircleCol(sx, sz, 2.7, Y - 1, Y + 8);
  c.w.addExclusion(sx, sz, 4.2);
  addSpot(c, siloF, 0, 3.8, false, true, 'maple');

  // crop field
  const fld = c.w.frame(-108, 27, 0, Y);
  for (let row = 0; row < 6; row++) {
    const lz = -3.2 + row * 1.28;
    lbox(c, fld, 'soil', 0, 0.06, lz, 8.4, 0.16, 0.72);
    for (let i = 0; i < 11; i++) {
      const lx = -3.7 + i * 0.74;
      lbox(c, fld, i % 3 === 0 ? 'cropGold' : 'cropGreen', lx, 0.42, lz, 0.42, 0.62, 0.42);
    }
  }
  // low fence around field
  const fw = 4.9, fd = 4.6;
  for (const side of [-1, 1]) {
    lbox(c, fld, 'trimWhite', 0, 0.5, side * fd, fw * 2, 0.12, 0.1);
    lbox(c, fld, 'trimWhite', 0, 0.9, side * fd, fw * 2, 0.12, 0.1);
    lbox(c, fld, 'trimWhite', side * fw, 0.5, 0, 0.1, 0.12, fd * 2);
    lbox(c, fld, 'trimWhite', side * fw, 0.9, 0, 0.1, 0.12, fd * 2);
    for (let i = -2; i <= 2; i++) {
      lbox(c, fld, 'trimWhite', i * (fw / 2.2), 0.55, side * fd, 0.16, 1.1, 0.16);
      lbox(c, fld, 'trimWhite', side * fw, 0.55, i * (fd / 2.2), 0.16, 1.1, 0.16);
    }
  }
  const [fcx, fcz] = c.w.toWorld(fld, 0, 0);
  c.w.addExclusion(fcx, fcz, 8.0);
  addSpot(c, fld, 0, 5.6, false, true, 'maple');
  addCrate(c, c.w.frame(-124, 5, 1, Y), 0, 0, 1.2);
  signBoard(c, -113.5, 41, 0, 'Maple Meadows', '#ff9b54', 'Windmill farmlands');
}

function rustworks(c: Ctx): void {
  const Y = 3.6;
  const wa = c.w.frame(114, 8, 0, Y);
  house(c, wa, {
    poiId: 'rustworks', w: 16, d: 10, h: 5.2, wall: 'metalLight', roof: 'flat', roofMat: 'metalDark',
    trim: 'metalDark', doorW: 3.8, doorH: 3.3, windows: false, flatStairs: 'right',
    extraIndoor: [{ lx: -4.6, lz: -1.5 }, { lx: 4.2, lz: 1.5 }],
  });
  // hazard stripes + vents
  lbox(c, wa, 'neonYellow', 0, 0.34, 5.06, 15.6, 0.22, 0.08);
  lbox(c, wa, 'neonYellow', -8.06, 0.34, 0, 0.08, 0.22, 9.6);
  for (const lx of [-4.8, 4.8]) {
    lcyl(c, wa, 'metalDark', lx, 5.48, -2.6, 0.7, 0.7, 0.8, 10);
    lcyl(c, wa, 'metalLight', lx, 6.28, -2.6, 0.95, 0.95, 0.16, 10);
  }
  const wb = c.w.frame(136, 25, 0, Y);
  house(c, wb, {
    poiId: 'rustworks', w: 12, d: 9, h: 4.8, wall: 'containerCream', roof: 'flat', roofMat: 'roofSlate',
    trim: 'metalDark', doorW: 3.2, doorH: 3.1, windows: false, flatStairs: 'left',
  });
  lbox(c, wb, 'containerCoral', 0, 0.3, 4.56, 11.7, 0.24, 0.08);

  container(c, c.w.frame(111, 25, 0, Y), 'containerCoral', 0, 'rustworks');
  container(c, c.w.frame(111, 25, 0, Y), 'containerNavy', 1);
  container(c, c.w.frame(129.5, 5.0, 1, Y), 'containerTeal', 0, 'rustworks');
  container(c, c.w.frame(139.5, 11, 0, Y), 'containerGold', 0, 'rustworks');
  container(c, c.w.frame(126.5, 38, 1, Y), 'containerNavy', 0, 'rustworks');
  container(c, c.w.frame(126.5, 38, 1, Y), 'containerCoral', 1);
  waterTower(c, c.w.frame(139, 38.5, 0, Y));
  buildCar(c, 112, 17, 0, 'carTeal', 'rustworks');
  buildCar(c, 123.5, 34.5, 1, 'carCoral', 'rustworks');
  // scattered crates & pipes
  const cr = c.w.frame(103, 8, 0, Y);
  addCrate(c, cr, 0, 0, 1.4);
  addCrate(c, cr, 1.5, 0.3, 1.1);
  addCrate(c, c.w.frame(118.5, 32.5, 0, Y), 0, 0, 1.3);
  addCrate(c, c.w.frame(133.5, 15.5, 0, Y), 0, 0, 1.2);
  // tall smoke-stack pipes
  const pf = c.w.frame(117, 29, 0, Y);
  for (const lz of [-0.7, 0.7]) {
    lcyl(c, pf, 'metalDark', 0, 0, lz, 0.6, 0.68, 5.4, 10);
    lcyl(c, pf, 'neonYellow', 0, 4.8, lz, 0.63, 0.66, 0.35, 10);
    const [px, pz] = c.w.toWorld(pf, 0, lz);
    c.w.addCircleCol(px, pz, 0.72, Y - 1, Y + 5.2);
  }
  c.w.addExclusion(117, 29, 4.0);
  addSpot(c, c.w.frame(117, 19, 0, Y), 0, 0, false, true, 'rustworks');
  signBoard(c, 112.5, 51.5, 0, 'Rustworks', '#ff7a59', 'Warehouses & containers');
}

function cove(c: Ctx): void {
  const Y = 1.7;
  const center = c.w.frame(28, 126, 0, Y);
  pier(c, center, 'cove');
  lighthouse(c, c.w.frame(12, 118, 0, Y), 'cove');
  house(c, c.w.frame(23, 110, 0, Y), {
    poiId: 'cove', w: 6.2, d: 5.4, h: 2.9, wall: 'wallCoral', roof: 'gable', roofMat: 'roofTeal',
    trim: 'trimWhite', roofH: 2.0, deco: 'hut', awning: 'roofGold', windows: true,
  });
  house(c, c.w.frame(44, 111.5, 0, Y), {
    poiId: 'cove', w: 6.4, d: 5.4, h: 2.9, wall: 'wallSky', roof: 'gable', roofMat: 'roofGold',
    trim: 'trimWhite', roofH: 2.1, deco: 'hut', awning: 'roofTeal',
  });
  house(c, c.w.frame(46, 128, 3, Y), {
    poiId: 'cove', w: 6.2, d: 5.6, h: 3.0, wall: 'wallLemon', roof: 'gable', roofMat: 'roofRed',
    trim: 'trimWhite', roofH: 2.0, deco: 'hut', awning: 'roofRed',
  });
  house(c, c.w.frame(11, 130, 1, Y), {
    poiId: 'cove', w: 6.2, d: 5.6, h: 3.0, wall: 'wallMint', roof: 'gable', roofMat: 'roofTeal',
    trim: 'trimWhite', roofH: 2.0, deco: 'hut', awning: 'roofRed',
  });
  // surfboards stuck in the sand
  const boards: [number, number, number, string][] = [
    [39, 131.5, 0.35, 'neonCyan'], [40.3, 130.6, -0.3, 'neonPink'], [37.6, 133, 0.2, 'roofGold'],
  ];
  for (const [bx, bz, tilt, mat] of boards) {
    const y = c.w.heightAt(bx, bz);
    c.b.box(mat, bx, y + 0.95, bz, 0.56, 2.1, 0.13, 0.4, 0.2, tilt);
    c.b.box('trimWhite', bx, y + 0.95, bz, 0.12, 2.0, 0.15, 0.4, 0.2, tilt);
  }
  addProp(c, 'campfire_stones', 35.5, 137, 3.2);
  addProp(c, 'log', 38.2, 136, 3.0, 0.7);
  addCrate(c, c.w.frame(33, 133.5, 0, Y), 0, 0, 1.2);
  addCrate(c, c.w.frame(31.3, 133.8, 0, Y), 0, 0, 0.95);
  addSpot(c, c.w.frame(35.5, 136.5, 0, Y), 0, 0, false, true, 'cove');
  signBoard(c, 39.5, 92.5, Math.PI, 'Coral Cove', '#37d5d0', 'Beach huts & pier');
}

function cedar(c: Ctx): void {
  const Y = 4.4;
  house(c, c.w.frame(-100, -128, 0, Y), {
    poiId: 'cedar', w: 7.6, d: 6.0, h: 3.1, wall: 'wallWood', roof: 'gable', roofMat: 'roofBrown',
    trim: 'woodDark', roofH: 2.2, chimney: true, deco: 'cabin', awning: 'roofBrown', lit: true,
  });
  house(c, c.w.frame(-78, -134, 0, Y), {
    poiId: 'cedar', w: 7.2, d: 6.0, h: 3.1, wall: 'wallSand', roof: 'gable', roofMat: 'roofSlate',
    trim: 'woodDark', roofH: 2.15, chimney: true, deco: 'cabin', awning: 'roofSlate',
  });
  house(c, c.w.frame(-108, -108, 1, Y), {
    poiId: 'cedar', w: 7.4, d: 6.0, h: 3.2, wall: 'wallWood', roof: 'gable', roofMat: 'roofBrown',
    trim: 'woodDark', roofH: 2.2, deco: 'cabin', awning: 'roofTeal', lit: true,
  });
  watchtower(c, c.w.frame(-94, -112, 0, Y), 'cedar', 5.2);

  // camp by the pond
  const campX = -90, campZ = -97.5;
  addProp(c, 'campfire_stones', campX, campZ, 3.4);
  addProp(c, 'log', campX - 2.0, campZ + 2.2, 2.8, 0.9);
  addProp(c, 'log', campX + 2.6, campZ + 1.5, 2.8, -0.8);
  addProp(c, 'tent_detailedOpen', -96.5, -92.5, 4.0, 0.6);
  addProp(c, 'tent_detailedOpen', -86.5, -106.0, 4.0, -0.6);
  addProp(c, 'log_stack', -96.0, -101.5, 2.6, 0.3);
  addProp(c, 'sign', -84, -95.5, 3.0, 0.4);
  c.w.addExclusion(campX, campZ, 8.0);
  addSpot(c, { ...c.w.frame(campX, campZ, 0, c.w.heightAt(campX, campZ)) }, 0.5, 3.0, false, true, 'cedar');
  addSpot(c, c.w.frame(-95.2, -90.8, 0), 0, 0, false, true, 'cedar');
  addSpot(c, c.w.frame(-85.6, -104.2, 0), 0, 0, false, true, 'cedar');
  addProp(c, 'statue_obelisk', -97, -116, 4.2, 0.3);
  c.w.addCircleCol(-97, -116, 1.0, Y - 1, Y + 4.5);
  addCrate(c, c.w.frame(-88.5, -114.8, 0, Y), 0, 0, 1.15);
  signBoard(c, -85.5, -72.5, 0, 'Cedar Ridge', '#6fcf6a', 'Forest camp & pond');
}

function sunset(c: Ctx): void {
  const Y = 3.8;
  const motel = c.w.frame(64, -133, 0, Y);
  house(c, motel, {
    poiId: 'sunset', w: 17, d: 7, h: 3.3, wall: 'wallMint', roof: 'flat', roofMat: 'roofSlate',
    trim: 'trimWhite', doorW: 2.2, flatStairs: 'left', deco: 'motel', lit: true,
    extraIndoor: [{ lx: 6.1, lz: -0.6 }, { lx: -6.1, lz: -0.6 }],
  });
  // rooftop sign frame on motel
  const roofLy = 3.58;
  for (const lx of [-3.2, 3.2]) lbox(c, motel, 'metalDark', lx, roofLy + 0.75, 2.4, 0.16, 1.5, 0.16);
  lbox(c, motel, 'trimDark', 0, roofLy + 1.45, 2.4, 7.0, 1.25, 0.22);
  lbox(c, motel, 'neonPink', 0, roofLy + 1.45, 2.53, 6.6, 0.14, 0.06);
  lbox(c, motel, 'neonCyan', 0, roofLy + 0.92, 2.53, 6.6, 0.12, 0.06);
  lbox(c, motel, 'neonCyan', 0, roofLy + 1.98, 2.53, 6.6, 0.12, 0.06);

  const diner = c.w.frame(82, -118.5, 0, Y);
  house(c, diner, {
    poiId: 'sunset', w: 8.6, d: 6.2, h: 3.5, wall: 'trimWhite', roof: 'flat', roofMat: 'roofRed',
    trim: 'trimWhite', doorW: 2.0, doorH: 2.35, deco: 'diner', accent: 'neonPink', awning: 'neonPink', lit: true,
  });
  lbox(c, diner, 'trimDark', 0, 3.78 + 0.55, 1.2, 5.2, 1.0, 0.22);
  lbox(c, diner, 'neonPink', 0, 3.78 + 0.55, 1.33, 4.9, 0.12, 0.06);
  lbox(c, diner, 'neonCyan', 0, 3.78 + 0.85, 1.33, 4.9, 0.1, 0.06);
  lbox(c, diner, 'neonCyan', 0, 3.78 + 0.25, 1.33, 4.9, 0.1, 0.06);

  gasCanopy(c, c.w.frame(59.5, -117, 0, Y), 'sunset');
  buildCar(c, 56.5, -123.5, 1, 'carYellow', 'sunset');
  buildCar(c, 91, -124.5, 1, 'carBlue', 'sunset');
  addCrate(c, c.w.frame(70, -114, 0, Y), 0, 0, 1.2);
  addCrate(c, c.w.frame(70.2, -112.6, 0, Y), 0, 0, 0.95);
  // retro star sign / tall sign
  const sf = c.w.frame(74.5, -108.5, 0, Y);
  lbox(c, sf, 'metalDark', 0, 2.3, 0, 0.28, 4.6, 0.28);
  lbox(c, sf, 'roofRed', 0, 4.4, 0, 2.4, 2.4, 0.35, 0, 0, Math.PI / 4);
  lbox(c, sf, 'neonYellow', 0, 4.4, 0.2, 1.2, 1.2, 0.08, 0, 0, Math.PI / 4);
  lbox(c, sf, 'neonCyan', 0, 5.72, 0, 0.15, 0.6, 0.15);
  c.w.addCircleCol(74.5, -108.5, 0.55, Y - 1, Y + 5);
  c.w.addExclusion(74.5, -108.5, 3.4);
  addSpot(c, sf, 1.9, 1.0, false, true, 'sunset');
  signBoard(c, 67.5, -90.5, 0, 'Sunset Stop', '#ff6ea9', 'Motel & diner');
}

// ------------------------------------------------------------------ entry

export function buildStructures(world: World, pack: AssetPack): void {
  const b = new Builder(world);
  const c: Ctx = { w: world, b, pack };
  harbor(c);
  maple(c);
  rustworks(c);
  cove(c);
  cedar(c);
  sunset(c);
  // ambient litter crates around POI edges (extra cover)
  b.finish();
}
