import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';

export interface PlayOptions {
  loop?: boolean;
  clamp?: boolean;
  fade?: number;
  timeScale?: number;
  force?: boolean;
  startAt?: number;
}

/**
 * Wraps a Kenney Blocky Character GLB.
 * Root sits at the feet and faces +Z. Visual is normalized to a target height.
 */
export class CharacterRig {
  readonly root = new THREE.Group();
  readonly visual = new THREE.Group();
  readonly mixer: THREE.AnimationMixer;
  private readonly actions = new Map<string, THREE.AnimationAction>();
  private current: THREE.AnimationAction | null = null;
  currentName = '';
  private raw: THREE.Object3D;

  constructor(gltf: GLTF, height = 1.86) {
    this.raw = gltf.scene.clone(true);
    this.raw.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(this.raw);
    const nativeH = Math.max(0.01, box.max.y - box.min.y);
    const s = height / nativeH;
    this.raw.scale.multiplyScalar(s);
    this.raw.position.set(
      -((box.min.x + box.max.x) / 2) * s,
      -box.min.y * s,
      -((box.min.z + box.max.z) / 2) * s,
    );
    this.raw.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.castShadow = true;
        m.receiveShadow = false;
        m.frustumCulled = false;
      }
    });
    this.visual.add(this.raw);
    this.root.add(this.visual);
    this.mixer = new THREE.AnimationMixer(this.raw);
    for (const clip of gltf.animations) {
      const a = this.mixer.clipAction(clip);
      this.actions.set(clip.name, a);
    }
    this.mixer.addEventListener('finished', (ev) => {
      // When a one-shot finishes, leave the final pose unless caller changes it.
      void ev;
    });
  }

  has(name: string): boolean {
    return this.actions.has(name);
  }

  play(name: string, opts: PlayOptions = {}): void {
    const { loop = true, clamp = false, fade = 0.16, timeScale = 1, force = false, startAt = 0 } = opts;
    let action = this.actions.get(name);
    let resolved = name;
    if (!action) {
      // Fall back to a neutral clip when a model does not provide the requested one.
      for (const fb of ['idle', 'static']) {
        const a = this.actions.get(fb);
        if (a) { action = a; resolved = fb; break; }
      }
    }
    if (!action) {
      for (const [n, a] of this.actions) { action = a; resolved = n; break; }
    }
    if (!action) return;
    if (!force && this.current === action && this.currentName === resolved) {
      action.setEffectiveTimeScale(timeScale);
      return;
    }
    const prev = this.current;
    action.reset();
    action.enabled = true;
    action.setEffectiveTimeScale(timeScale);
    action.setEffectiveWeight(1);
    action.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
    action.clampWhenFinished = clamp;
    action.time = startAt;
    action.play();
    if (prev && prev !== action) {
      if (fade > 0) {
        prev.fadeOut(fade);
        action.fadeIn(fade);
      } else {
        prev.stop();
      }
    }
    this.current = action;
    this.currentName = resolved;
  }

  update(dt: number): void {
    this.mixer.update(dt);
  }

  setVisible(v: boolean): void {
    this.root.visible = v;
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.raw);
    this.actions.clear();
    this.current = null;
    this.currentName = '';
    this.root.removeFromParent();
  }
}

/** A stylized paraglider wing with struts and a control bar, mounted above a character. */
export function createGlider(colorA = 0xffd23f, colorB = 0x2fe6ff): THREE.Group {
  const g = new THREE.Group();
  const matA = new THREE.MeshStandardMaterial({ color: colorA, roughness: 0.5, metalness: 0.05, side: THREE.DoubleSide });
  const matB = new THREE.MeshStandardMaterial({ color: colorB, roughness: 0.5, metalness: 0.05, side: THREE.DoubleSide });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1a2942, roughness: 0.6, metalness: 0.3 });
  const wing = (radius: number, chord: number, thetaStart: number, thetaLen: number): THREE.BufferGeometry => {
    const geo = new THREE.CylinderGeometry(radius, radius, chord, 18, 1, true, thetaStart, thetaLen);
    geo.rotateZ(Math.PI / 2);
    geo.rotateY(Math.PI / 2);
    geo.scale(1, 0.36, 1);
    return geo;
  };
  const wingY = 2.66;
  const canopy = new THREE.Mesh(wing(2.55, 1.6, 0, Math.PI), matA);
  canopy.position.set(0, wingY, -0.05);
  g.add(canopy);
  for (const [start, len] of [[Math.PI / 2 - 0.24, 0.48], [Math.PI / 2 - 1.02, 0.14], [Math.PI / 2 + 0.88, 0.14]] as const) {
    const panel = new THREE.Mesh(wing(2.575, 1.62, start, len), matB);
    panel.position.copy(canopy.position);
    g.add(panel);
  }
  const addStrut = (ax: number, ay: number, az: number, bx: number, by: number, bz: number): void => {
    const a = new THREE.Vector3(ax, ay, az), b = new THREE.Vector3(bx, by, bz);
    const len = a.distanceTo(b);
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, len, 5), dark);
    m.position.copy(a).add(b).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
    m.castShadow = true;
    g.add(m);
  };
  for (const sx of [-1, 1]) {
    addStrut(sx * 2.25, wingY + 0.2, 0.25, sx * 0.32, 1.5, 0.28);
    addStrut(sx * 2.25, wingY + 0.2, -0.3, sx * 0.32, 1.5, 0.22);
    addStrut(sx * 1.3, wingY + 0.72, 0.12, sx * 0.3, 1.5, 0.26);
  }
  const bar = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.06, 0.06), dark);
  bar.position.set(0, 1.5, 0.28);
  bar.castShadow = true;
  g.add(bar);
  g.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) m.castShadow = true;
  });
  return g;
}
