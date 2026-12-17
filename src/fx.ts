import * as THREE from 'three';
import { TAU } from './utils';

interface Particle {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  size: number;
  gravity: number;
  drag: number;
  rot: THREE.Euler;
  rotVel: THREE.Vector3;
}

export interface BurstOptions {
  count?: number;
  colors?: (string | number)[];
  speed?: [number, number];
  size?: [number, number];
  life?: [number, number];
  gravity?: number;
  drag?: number;
  up?: number;
  horizontal?: number;
  spread?: number;
}

interface Tracer {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
}

const MAX_PARTICLES = 460;

/** Lightweight pooled particles and bullet tracers. */
export class Fx {
  private scene: THREE.Scene;
  private mesh: THREE.InstancedMesh;
  private parts: Particle[];
  private cursor = 0;
  private dummy = new THREE.Object3D();
  private color = new THREE.Color();
  private tracers: Tracer[] = [];
  private tracerCursor = 0;
  private tracerGeo: THREE.BufferGeometry;
  private activeCount = 0;
  private matrixDirty = false;
  private disposed = false;
  private tmpA = new THREE.Vector3();
  private tmpB = new THREE.Vector3();
  private tmpDir = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX_PARTICLES);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.scene.add(this.mesh);
    this.parts = [];
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p: Particle = {
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0, maxLife: 1, size: 0.1, gravity: -12, drag: 0.5,
        rot: new THREE.Euler(),
        rotVel: new THREE.Vector3(),
      };
      this.parts.push(p);
      this.dummy.position.set(0, -999, 0);
      this.dummy.scale.setScalar(0.0001);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      this.mesh.setColorAt(i, this.color.set(0xffffff));
    }
    this.mesh.instanceColor!.needsUpdate = true;

    this.tracerGeo = new THREE.BoxGeometry(1, 1, 1);
    for (let i = 0; i < 26; i++) {
      const m = new THREE.MeshBasicMaterial({
        color: 0xffe08a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending,
        depthWrite: false, toneMapped: false,
      });
      const mesh = new THREE.Mesh(this.tracerGeo, m);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 4;
      scene.add(mesh);
      this.tracers.push({ mesh, mat: m, life: 0, maxLife: 0.08 });
    }
  }

  burst(pos: { x: number; y: number; z: number }, opts: BurstOptions = {}): void {
    if (this.disposed) return;
    const count = opts.count ?? 10;
    const colors = opts.colors ?? ['#ffffff', '#ffe38c'];
    const speed = opts.speed ?? [2, 7];
    const size = opts.size ?? [0.07, 0.16];
    const life = opts.life ?? [0.25, 0.6];
    const gravity = opts.gravity ?? -14;
    const drag = opts.drag ?? 0.4;
    const up = opts.up ?? 2.5;
    const horizontal = opts.horizontal ?? 1;
    for (let n = 0; n < count; n++) {
      const p = this.parts[this.cursor];
      const idx = this.cursor;
      this.cursor = (this.cursor + 1) % MAX_PARTICLES;
      const ang = Math.random() * TAU;
      const sp = speed[0] + Math.random() * (speed[1] - speed[0]);
      if (!p.active) this.activeCount++;
      p.active = true;
      p.pos.set(pos.x, pos.y, pos.z);
      p.vel.set(Math.cos(ang) * sp * horizontal, (Math.random() * 0.7 + 0.3) * sp * 0.5 + up, Math.sin(ang) * sp * horizontal);
      p.life = p.maxLife = life[0] + Math.random() * (life[1] - life[0]);
      p.size = size[0] + Math.random() * (size[1] - size[0]);
      p.gravity = gravity;
      p.drag = drag;
      p.rot.set(Math.random() * TAU, Math.random() * TAU, Math.random() * TAU);
      p.rotVel.set((Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12);
      this.color.set(colors[Math.floor(Math.random() * colors.length)]);
      this.mesh.setColorAt(idx, this.color);
    }
    this.mesh.instanceColor!.needsUpdate = true;
    this.matrixDirty = true;
  }

  tracer(from: THREE.Vector3, to: THREE.Vector3, color: string | number, width = 0.045, life = 0.075): void {
    if (this.disposed || !this.tracers.length) return;
    const t = this.tracers[this.tracerCursor];
    this.tracerCursor = (this.tracerCursor + 1) % this.tracers.length;
    const a = this.tmpA.copy(from);
    const b = this.tmpB.copy(to);
    const len = a.distanceTo(b);
    if (len < 0.2) return;
    // Start a little in front of the muzzle so the tracer does not fill the camera.
    const dir = this.tmpDir.copy(b).sub(a).normalize();
    a.addScaledVector(dir, Math.min(0.6, len * 0.2));
    const len2 = a.distanceTo(b);
    t.mesh.position.copy(a).add(b).multiplyScalar(0.5);
    t.mesh.lookAt(b);
    t.mesh.scale.set(width, width, len2);
    t.mat.color.set(color);
    t.mat.opacity = 0.95;
    t.life = t.maxLife = life;
    t.mesh.visible = true;
  }

  update(dt: number): void {
    if (this.disposed) return;
    if (this.activeCount > 0 || this.matrixDirty) {
      const d = this.dummy;
      for (let i = 0; i < MAX_PARTICLES; i++) {
        const p = this.parts[i];
        if (!p.active) continue;
        p.life -= dt;
        if (p.life <= 0) {
          p.active = false;
          this.activeCount = Math.max(0, this.activeCount - 1);
          d.position.set(0, -999, 0);
          d.scale.setScalar(0.0001);
          d.updateMatrix();
          this.mesh.setMatrixAt(i, d.matrix);
          continue;
        }
        p.vel.y += p.gravity * dt;
        p.vel.multiplyScalar(Math.max(0, 1 - p.drag * dt));
        p.pos.addScaledVector(p.vel, dt);
        if (p.pos.y < -2 && p.gravity < 0) {
          p.active = false;
          this.activeCount = Math.max(0, this.activeCount - 1);
          d.position.set(0, -999, 0);
          d.scale.setScalar(0.0001);
          d.updateMatrix();
          this.mesh.setMatrixAt(i, d.matrix);
          continue;
        }
        p.rot.x += p.rotVel.x * dt;
        p.rot.y += p.rotVel.y * dt;
        p.rot.z += p.rotVel.z * dt;
        const k = Math.min(1, p.life / (p.maxLife * 0.4));
        d.position.copy(p.pos);
        d.rotation.copy(p.rot);
        d.scale.setScalar(p.size * k);
        d.updateMatrix();
        this.mesh.setMatrixAt(i, d.matrix);
      }
      this.mesh.instanceMatrix.needsUpdate = true;
      this.matrixDirty = false;
    }

    for (const t of this.tracers) {
      if (t.life <= 0) continue;
      t.life -= dt;
      if (t.life <= 0) {
        t.mesh.visible = false;
        t.mat.opacity = 0;
      } else {
        t.mat.opacity = 0.95 * (t.life / t.maxLife);
      }
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    for (const t of this.tracers) {
      this.scene.remove(t.mesh);
      t.mat.dispose();
    }
    this.tracerGeo.dispose();
    this.tracers = [];
    for (const p of this.parts) p.active = false;
    this.activeCount = 0;
  }
}
