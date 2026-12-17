import * as THREE from 'three';
import {
  POIS, STORM_PHASES, STORM_START_RADIUS, type PoiDef,
} from './config';
import { RNG, clamp, formatTime, lerp, smoothstep } from './utils';
import type { World } from './world';
import type { Game } from './game';

export type StormMode = 'wait' | 'shrink' | 'final';
export type StormEvent = 'shrinkStart' | 'zoneReady' | 'finalStorm';

export interface StormStatus {
  mode: StormMode;
  phaseIndex: number;
  timeLeft: number;
  main: string;
  sub: string;
  urgent: boolean;
}

export class StormManager {
  phaseIndex = 0;
  mode: StormMode = 'wait';
  timeLeft = STORM_PHASES[0].wait;
  currentCenter = new THREE.Vector2(0, 0);
  currentRadius = STORM_START_RADIUS;
  nextCenter = new THREE.Vector2(0, 0);
  nextRadius = STORM_START_RADIUS;
  dps = STORM_PHASES[0].dps;
  finalPoi: PoiDef;
  onEvent: ((ev: StormEvent) => void) | null = null;
  onTick: ((dps: number) => void) | null = null;

  private rng: RNG;
  private world: World;
  private scene: THREE.Scene;
  private shrinkDur = 1;
  private startCenter = new THREE.Vector2();
  private startRadius = STORM_START_RADIUS;
  private tickTimer = 0.6;
  private wall: THREE.Mesh;
  private wallMat: THREE.ShaderMaterial;
  private ring: THREE.Mesh;
  private ringMat: THREE.MeshBasicMaterial;

  constructor(scene: THREE.Scene, world: World, seed: number) {
    this.scene = scene;
    this.world = world;
    this.rng = new RNG(seed);
    this.finalPoi = this.rng.pick(POIS);
    this.pickNextTarget(0);

    const geo = new THREE.CylinderGeometry(1, 1, 170, 96, 1, true);
    this.wallMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
      uniforms: { uTime: { value: 0 } },
      vertexShader: /* glsl */`
        varying vec2 vUv;
        varying vec3 vW;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vW = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */`
        uniform float uTime;
        varying vec2 vUv;
        varying vec3 vW;
        void main() {
          float h = vUv.y;
          float t = uTime;
          float flow = sin(vUv.x * 38.0 + h * 7.0 - t * 0.7 + sin(vW.x * 0.02 + vW.z * 0.02) * 1.6) * 0.5 + 0.5;
          float flow2 = sin(vUv.x * 84.0 - h * 16.0 + t * 1.15) * 0.5 + 0.5;
          float streak = smoothstep(0.48, 0.94, flow * 0.62 + flow2 * 0.38);
          float fade = pow(clamp(1.0 - h, 0.0, 1.0), 1.9) * smoothstep(1.0, 0.72, h);
          vec3 deep = vec3(0.17, 0.06, 0.44);
          vec3 mid = vec3(0.47, 0.17, 0.92);
          vec3 hot = vec3(0.80, 0.44, 1.0);
          vec3 col = mix(deep, mid, clamp(0.30 + 0.45 * h + 0.25 * streak, 0.0, 1.0));
          col = mix(col, hot, streak * 0.45);
          col = mix(col, vec3(0.42, 0.90, 1.0), pow(clamp(1.0 - h, 0.0, 1.0), 6.0) * 0.55);
          float alpha = (0.08 + 0.24 * streak) * fade + pow(clamp(1.0 - h, 0.0, 1.0), 9.0) * 0.45;
          gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.72));
        }
      `,
    });
    this.wall = new THREE.Mesh(geo, this.wallMat);
    this.wall.position.y = 68;
    this.wall.renderOrder = 5;
    this.wall.frustumCulled = false;
    this.scene.add(this.wall);

    const ringGeo = new THREE.RingGeometry(0.987, 1.0, 128);
    ringGeo.rotateX(-Math.PI / 2);
    this.ringMat = new THREE.MeshBasicMaterial({
      color: 0x5ff2ff, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false,
      blending: THREE.AdditiveBlending, toneMapped: false,
    });
    this.ring = new THREE.Mesh(ringGeo, this.ringMat);
    this.ring.renderOrder = 3;
    this.ring.frustumCulled = false;
    this.scene.add(this.ring);
    this.syncVisuals(0);
  }

  private pickNextTarget(phaseIdx: number): void {
    const phase = STORM_PHASES[Math.min(phaseIdx, STORM_PHASES.length - 1)];
    const r = phase.radius;
    const cur = this.currentCenter;
    const allowed = Math.max(0, this.currentRadius - r - 1.0);
    const dx = this.finalPoi.x - cur.x;
    const dz = this.finalPoi.z - cur.y;
    const d = Math.hypot(dx, dz) || 1;
    const step = Math.min(d, allowed) * this.rng.range(0.62, 1.0);
    let nx = cur.x + (dx / d) * step;
    let nz = cur.y + (dz / d) * step;
    const slack = allowed - step;
    if (slack > 0.5) {
      const sign = this.rng.chance(0.5) ? 1 : -1;
      const jitter = this.rng.range(0.2, 0.85) * slack * sign;
      nx += (-dz / d) * jitter;
      nz += (dx / d) * jitter;
    }
    const md = Math.hypot(nx - cur.x, nz - cur.y);
    if (md > allowed && md > 0) {
      nx = cur.x + (nx - cur.x) * (allowed / md);
      nz = cur.y + (nz - cur.y) * (allowed / md);
    }
    this.nextCenter.set(nx, nz);
    this.nextRadius = r;
  }

  isOutside(x: number, z: number): boolean {
    return Math.hypot(x - this.currentCenter.x, z - this.currentCenter.y) > this.currentRadius;
  }

  distanceOutside(x: number, z: number): number {
    return Math.max(0, Math.hypot(x - this.currentCenter.x, z - this.currentCenter.y) - this.currentRadius);
  }

  isOutsideNext(x: number, z: number, margin = 0): boolean {
    return Math.hypot(x - this.nextCenter.x, z - this.nextCenter.y) > Math.max(1, this.nextRadius - margin);
  }

  /** Returns a point near the center of the next safe circle. */
  safePoint(out: THREE.Vector2, spread = 0.45): THREE.Vector2 {
    const r = Math.max(0, this.nextRadius * spread);
    const a = Math.random() * Math.PI * 2;
    const d = Math.sqrt(Math.random()) * r;
    return out.set(this.nextCenter.x + Math.cos(a) * d, this.nextCenter.y + Math.sin(a) * d);
  }

  getStatus(): StormStatus {
    const urgent = this.mode !== 'wait';
    if (this.mode === 'final') {
      return { mode: 'final', phaseIndex: this.phaseIndex, timeLeft: 0, main: 'FINAL', sub: 'Sudden storm — stay in the eye!', urgent: true };
    }
    const mm = formatTime(this.timeLeft);
    if (this.mode === 'wait') {
      return {
        mode: 'wait', phaseIndex: this.phaseIndex, timeLeft: this.timeLeft, main: mm,
        sub: this.phaseIndex === 0 ? 'Storm eye shrinks in' : 'Next storm closes in', urgent: false,
      };
    }
    return { mode: 'shrink', phaseIndex: this.phaseIndex, timeLeft: this.timeLeft, main: mm, sub: 'Storm closing — reach the safe zone!', urgent };
  }

  update(dt: number, time: number): void {
    if (this.mode === 'wait') {
      this.timeLeft -= dt;
      if (this.timeLeft <= 0) {
        const shrink = STORM_PHASES[this.phaseIndex].shrink;
        this.mode = 'shrink';
        this.shrinkDur = shrink;
        this.timeLeft = shrink;
        this.startCenter.copy(this.currentCenter);
        this.startRadius = this.currentRadius;
        this.onEvent?.('shrinkStart');
      }
    } else if (this.mode === 'shrink') {
      this.timeLeft -= dt;
      const t = clamp(1 - this.timeLeft / this.shrinkDur, 0, 1);
      const e = smoothstep(0, 1, t);
      this.currentCenter.set(
        lerp(this.startCenter.x, this.nextCenter.x, e),
        lerp(this.startCenter.y, this.nextCenter.y, e),
      );
      this.currentRadius = lerp(this.startRadius, this.nextRadius, e);
      if (this.timeLeft <= 0) {
        this.currentCenter.copy(this.nextCenter);
        this.currentRadius = this.nextRadius;
        if (this.phaseIndex + 1 < STORM_PHASES.length) {
          this.phaseIndex++;
          this.mode = 'wait';
          this.timeLeft = STORM_PHASES[this.phaseIndex].wait;
          this.pickNextTarget(this.phaseIndex);
          this.onEvent?.('zoneReady');
        } else {
          this.mode = 'final';
          this.timeLeft = 0;
          this.onEvent?.('finalStorm');
        }
      }
    }
    this.dps = this.mode === 'final' ? 25 : STORM_PHASES[Math.min(this.phaseIndex, STORM_PHASES.length - 1)].dps;

    this.tickTimer -= dt;
    if (this.tickTimer <= 0) {
      this.tickTimer += 1;
      this.onTick?.(this.dps);
    }
    this.syncVisuals(time);
  }

  private syncVisuals(time: number): void {
    this.wallMat.uniforms.uTime.value = time;
    this.wall.scale.set(this.currentRadius, 1, this.currentRadius);
    this.wall.position.set(this.currentCenter.x, 68, this.currentCenter.y);
    if (this.mode === 'final') {
      this.ring.visible = false;
    } else {
      this.ring.visible = true;
      this.ring.position.set(this.nextCenter.x, this.world.heightAt(this.nextCenter.x, this.nextCenter.y) + 0.9, this.nextCenter.y);
      this.ring.scale.set(this.nextRadius, 1, this.nextRadius);
      this.ringMat.opacity = 0.62 + 0.25 * Math.sin(time * 2.4);
    }
  }

  dispose(): void {
    this.scene.remove(this.wall);
    this.scene.remove(this.ring);
    this.wall.geometry.dispose();
    this.wallMat.dispose();
    this.ring.geometry.dispose();
    this.ringMat.dispose();
  }
}
