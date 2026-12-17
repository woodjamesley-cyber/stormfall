import * as THREE from 'three';
import type { AssetPack } from './assets';
import { createCrateModel } from './assets';
import { CharacterRig } from './characters';
import { HEROES, type HeroDef } from './config';
import { TAU, clamp } from './utils';

/** 3D title diorama: a floating sky island with the selected hero. */
export class MenuScene {
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  private pack: AssetPack;
  private rig: CharacterRig | null = null;
  private rigHolder = new THREE.Group();
  private hero: HeroDef = HEROES[0];
  private time = 0;
  private sway = new THREE.Vector3();
  private lookTarget = new THREE.Vector3(-1.35, 1.68, 0);
  private baseCam = new THREE.Vector3(-0.35, 2.45, 7.75);
  private island = new THREE.Group();
  private floaters: { obj: THREE.Object3D; baseY: number; phase: number; amp: number; spin: number }[] = [];
  private petals: { mesh: THREE.Mesh; r: number; a: number; y: number; speed: number; phase: number }[] = [];
  private ringMat: THREE.MeshBasicMaterial;
  private sunDisc: THREE.Mesh;
  private haloMat: THREE.MeshBasicMaterial;
  private aspect = 16 / 9;
  private heroShift = 0;
  private heroShiftTarget = 0;

  constructor(pack: AssetPack) {
    this.pack = pack;
    this.camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 400);
    this.scene.fog = new THREE.FogExp2(0x241b4a, 0.012);
    this.buildSky();
    this.buildLights();
    this.buildIsland();
    this.buildFloaters();
    this.scene.add(this.rigHolder);
    this.ringMat = new THREE.MeshBasicMaterial({
      color: 0x62f3ff, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(1.25, 1.42, 48), this.ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.475;
    this.island.add(ring);
    this.sunDisc = new THREE.Mesh(
      new THREE.CircleGeometry(14, 40),
      new THREE.MeshBasicMaterial({ color: 0xffd48a, toneMapped: false, fog: false }),
    );
    this.sunDisc.position.set(36, 15, -140);
    this.sunDisc.scale.setScalar(0.82);
    this.scene.add(this.sunDisc);
    // Soft additive glow behind the sun disc (radial gradient sprite).
    const glowCv = document.createElement('canvas');
    glowCv.width = glowCv.height = 128;
    const gctx = glowCv.getContext('2d');
    if (gctx) {
      const grd = gctx.createRadialGradient(64, 64, 4, 64, 64, 64);
      grd.addColorStop(0, 'rgba(255,214,150,0.85)');
      grd.addColorStop(0.35, 'rgba(255,170,110,0.34)');
      grd.addColorStop(1, 'rgba(255,140,90,0)');
      gctx.fillStyle = grd;
      gctx.fillRect(0, 0, 128, 128);
    }
    const glowTex = new THREE.CanvasTexture(glowCv);
    glowTex.colorSpace = THREE.SRGBColorSpace;
    this.haloMat = new THREE.MeshBasicMaterial({
      map: glowTex, transparent: true, opacity: 0.9, depthWrite: false, fog: false, toneMapped: false, blending: THREE.AdditiveBlending,
    });
    const halo = new THREE.Mesh(new THREE.PlaneGeometry(82, 82), this.haloMat);
    halo.position.set(36, 15, -141);
    halo.renderOrder = -1;
    this.scene.add(halo);
  }

  private buildSky(): void {
    const geo = new THREE.SphereGeometry(220, 32, 20);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: { uTime: { value: 0 } },
      vertexShader: /* glsl */`
        varying vec3 vPos;
        void main() {
          vPos = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */`
        uniform float uTime;
        varying vec3 vPos;
        float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        void main() {
          vec3 d = normalize(vPos);
          float h = d.y;
          vec3 top = vec3(0.045, 0.06, 0.22);
          vec3 mid = vec3(0.28, 0.16, 0.52);
          vec3 low = vec3(0.95, 0.40, 0.44);
          vec3 horizon = vec3(1.0, 0.66, 0.38);
          vec3 col = mix(horizon, low, smoothstep(-0.08, 0.12, h));
          col = mix(col, mid, smoothstep(0.08, 0.38, h));
          col = mix(col, top, smoothstep(0.34, 0.82, h));
          // soft cloud bands
          float band = sin(d.x * 8.0 + uTime * 0.05) * sin(d.z * 6.0 + h * 12.0) * 0.5 + 0.5;
          band *= smoothstep(0.02, 0.2, h) * (1.0 - smoothstep(0.25, 0.55, h));
          col += vec3(1.0, 0.55, 0.55) * band * 0.12;
          // stars up high
          vec2 sp = d.xz / (abs(d.y) + 0.35) * 26.0;
          float star = step(0.994, hash(floor(sp)));
          col += vec3(0.85, 0.9, 1.0) * star * smoothstep(0.3, 0.7, h) * (0.6 + 0.4 * sin(uTime * 2.0 + hash(floor(sp)) * 40.0));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const sky = new THREE.Mesh(geo, mat);
    sky.frustumCulled = false;
    sky.name = 'menuSky';
    this.scene.add(sky);
  }

  private buildLights(): void {
    const hemi = new THREE.HemisphereLight(0xbfd4ff, 0x3c2c62, 0.95);
    this.scene.add(hemi);
    const key = new THREE.DirectionalLight(0xfff0d2, 2.6);
    key.position.set(4.2, 7.5, 6.0);
    key.target.position.set(0.2, 1.2, 0);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 30;
    key.shadow.camera.left = -6;
    key.shadow.camera.right = 6;
    key.shadow.camera.top = 6;
    key.shadow.camera.bottom = -6;
    key.shadow.bias = -0.0006;
    key.shadow.normalBias = 0.03;
    this.scene.add(key, key.target);
    const rim = new THREE.DirectionalLight(0xff7bc4, 1.5);
    rim.position.set(-6, 4, -5);
    this.scene.add(rim);
    const cyan = new THREE.PointLight(0x53e6ff, 26, 14, 1.8);
    cyan.position.set(-2.6, 1.4, 2.4);
    this.scene.add(cyan);
    const amber = new THREE.PointLight(0xffb347, 20, 12, 1.9);
    amber.position.set(2.8, 0.8, 2.2);
    this.scene.add(amber);
  }

  private nature(id: string, x: number, y: number, z: number, scale: number, rotY = 0, parent: THREE.Object3D = this.island): THREE.Group | null {
    const g = this.pack.nature.get(id);
    if (!g) return null;
    const holder = new THREE.Group();
    holder.add(g.scene.clone(true));
    holder.position.set(x, y, z);
    holder.scale.setScalar(scale);
    holder.rotation.y = rotY;
    holder.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; }
    });
    parent.add(holder);
    return holder;
  }

  private buildIsland(): void {
    const matGrass = new THREE.MeshStandardMaterial({ color: 0x5fc465, roughness: 0.92, flatShading: true });
    const matGrassDark = new THREE.MeshStandardMaterial({ color: 0x3f9b58, roughness: 0.95, flatShading: true });
    const matRock = new THREE.MeshStandardMaterial({ color: 0x5a4c86, roughness: 0.9, flatShading: true });
    const matRockDark = new THREE.MeshStandardMaterial({ color: 0x3a315f, roughness: 0.95, flatShading: true });
    const matGold = new THREE.MeshStandardMaterial({ color: 0xffc857, roughness: 0.3, metalness: 0.7, emissive: 0x4b2f00, emissiveIntensity: 0.5 });
    const matNavy = new THREE.MeshStandardMaterial({ color: 0x172444, roughness: 0.55, metalness: 0.3 });

    const cap = new THREE.Mesh(new THREE.CylinderGeometry(3.7, 3.35, 0.5, 9), matGrass);
    cap.position.y = -0.25;
    cap.receiveShadow = true;
    this.island.add(cap);
    const skirt = new THREE.Mesh(new THREE.CylinderGeometry(3.36, 3.1, 0.36, 9), matGrassDark);
    skirt.position.y = -0.68;
    this.island.add(skirt);
    const rock = new THREE.Mesh(new THREE.CylinderGeometry(3.1, 0.45, 3.6, 9), matRock);
    rock.position.y = -2.6;
    this.island.add(rock);
    const rock2 = new THREE.Mesh(new THREE.ConeGeometry(1.9, 3.0, 7), matRockDark);
    rock2.position.y = -5.2;
    rock2.rotation.y = 0.4;
    this.island.add(rock2);
    for (const [x, y, z, s] of [[2.5, -0.7, 1.7, 0.62], [-2.8, -0.8, 1.2, 0.5], [1.3, -1.2, 2.7, 0.42]]) {
      const r = new THREE.Mesh(new THREE.DodecahedronGeometry(s, 0), matRock);
      r.position.set(x, y, z);
      r.rotation.set(x, y * 2, z);
      r.castShadow = true;
      this.island.add(r);
    }
    // hero pedestal
    const ped = new THREE.Mesh(new THREE.CylinderGeometry(1.28, 1.52, 0.5, 6), matNavy);
    ped.position.set(0.35, 0.25, 0);
    ped.rotation.y = Math.PI / 6;
    ped.castShadow = true; ped.receiveShadow = true;
    this.island.add(ped);
    const trim = new THREE.Mesh(new THREE.TorusGeometry(1.33, 0.055, 6, 6), matGold);
    trim.rotation.x = Math.PI / 2;
    trim.rotation.z = Math.PI / 6;
    trim.position.set(0.35, 0.5, 0);
    this.island.add(trim);
    const trim2 = new THREE.Mesh(new THREE.TorusGeometry(1.5, 0.045, 6, 6), matGold);
    trim2.rotation.x = Math.PI / 2;
    trim2.rotation.z = Math.PI / 6;
    trim2.position.set(0.35, 0.04, 0);
    this.island.add(trim2);
    this.rigHolder.position.set(0.35, 0.5, 0);

    // scenery on the island (hero is around x=0.35, z=0)
    this.nature('tree_detailed', -2.35, 0.0, -1.15, 1.75, 0.6);
    this.nature('tree_cone_dark', -1.25, 0.0, -2.3, 1.9, 0.2);
    this.nature('tree_palm', 2.75, 0.0, -1.35, 1.65, 1.1);
    this.nature('tree_blocks', 2.95, 0.0, 0.55, 1.15, 2.0);
    this.nature('plant_bushLarge', -2.95, 0.0, 0.75, 1.35, 0.3);
    this.nature('plant_bush', 1.85, 0.0, 1.45, 1.1, 1.7);
    this.nature('rock_largeA', -1.55, 0.0, 1.85, 0.85, 0.9);
    this.nature('rock_largeC', 2.1, 0.0, 2.35, 0.7, 2.2);
    this.nature('grass_large', -0.25, 0.0, 2.5, 0.9, 1.1);
    this.nature('grass_leafsLarge', 2.0, 0.0, 0.15, 0.8, 0.2);
    this.nature('grass_leafsLarge', -2.55, 0.0, 2.35, 0.8, 1.9);
    this.nature('flower_redA', 2.55, 0.0, 2.05, 1.2, 0.4);
    this.nature('flower_yellowA', -1.1, 0.0, 2.55, 1.2, 1.5);
    this.nature('flower_purpleA', 1.15, 0.0, 2.75, 1.1, 2.7);
    this.nature('log', -2.35, 0.26, 1.45, 1.15, 0.8);
    this.nature('fence_planks', -0.8, 0.0, -2.95, 1.15, 0.15);
    this.nature('sign', 3.0, 0.0, 2.35, 1.0, -0.5);
    // loot crates near the hero
    const crates: [string, number, number, number, number][] = [
      ['crate-wide', 2.15, 0.0, 0.75, 0.62], ['crate-medium', 1.7, 0.0, 1.2, 0.55], ['crate-small', 2.5, 0.0, 0.25, 0.5],
    ];
    for (const [id, x, y, z, s] of crates) {
      const c = createCrateModel(this.pack, id, s);
      c.position.set(x, y, z);
      c.rotation.y = x * 1.7;
      c.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.castShadow = true; });
      this.island.add(c);
    }
    this.scene.add(this.island);
  }

  private buildFloaters(): void {
    const matRock = new THREE.MeshStandardMaterial({ color: 0x51467f, roughness: 0.95, flatShading: true });
    const matGrass = new THREE.MeshStandardMaterial({ color: 0x54b964, roughness: 0.95, flatShading: true });
    // Positions chosen so every rock sits fully inside the 16:9 and 16:10 menu frame.
    const defs: [number, number, number, number][] = [
      [-4.9, 2.9, -2.8, 0.5], [4.7, 3.5, -6.2, 0.3], [-2.2, 5.0, -7.0, 0.3], [3.6, 0.6, -2.6, 0.34], [1.2, 4.9, -9.0, 0.26],
    ];
    for (const [x, y, z, s] of defs) {
      const g = new THREE.Group();
      const rock = new THREE.Mesh(new THREE.ConeGeometry(s, s * 2.1, 6), matRock);
      rock.rotation.x = Math.PI;
      rock.position.y = -s * 0.95;
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(s, s * 0.95, s * 0.36, 6), matGrass);
      g.add(rock, cap);
      g.position.set(x, y, z);
      g.rotation.y = x * 1.3;
      this.scene.add(g);
      this.floaters.push({ obj: g, baseY: y, phase: Math.random() * TAU, amp: 0.22 + Math.random() * 0.2, spin: (Math.random() - 0.5) * 0.12 });
    }
    // petals
    const petalGeo = new THREE.CircleGeometry(0.06, 5);
    const colors = [0xffd1e0, 0xfff0c2, 0xffb86b, 0xbfe9ff, 0xff9de2];
    for (let i = 0; i < 40; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: colors[i % colors.length], side: THREE.DoubleSide, transparent: true, opacity: 0.9, toneMapped: false });
      const mesh = new THREE.Mesh(petalGeo, mat);
      const r = 1.4 + Math.random() * 3.6;
      this.scene.add(mesh);
      this.petals.push({ mesh, r, a: Math.random() * TAU, y: 0.4 + Math.random() * 4.6, speed: 0.08 + Math.random() * 0.16, phase: Math.random() * TAU });
    }
    // Distant cloud puffs, placed by view angle so they frame the sky and leave the sun clear.
    const cloudMat = new THREE.MeshStandardMaterial({
      color: 0xffe6f0, roughness: 1, transparent: true, opacity: 0.56, emissive: 0x8a5a7a, emissiveIntensity: 0.55, depthWrite: false,
    });
    const camX = -0.35, camY = 2.45, camZ = 7.75;
    const viewAz = Math.atan2(-1.35 - camX, -(0 - camZ));
    // [azimuth relative to view centre, elevation, distance, scale]
    const cloudDefs: [number, number, number, number][] = [
      [-0.06, 0.20, 34, 1.7], [0.36, 0.27, 50, 1.4], [0.06, 0.25, 40, 1.3],
      [-0.34, 0.11, 36, 1.6], [-0.52, 0.22, 30, 1.5], [0.10, 0.02, 58, 1.2],
    ];
    for (let i = 0; i < cloudDefs.length; i++) {
      const [relAz, el, dist, sc] = cloudDefs[i];
      const g = new THREE.Group();
      const n = 3 + (i % 3);
      for (let k = 0; k < n; k++) {
        const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(1.0 + Math.random() * 0.9, 1), cloudMat);
        puff.position.set((k - n / 2) * 1.25 + Math.random() * 0.4, Math.random() * 0.4, Math.random() * 0.6);
        puff.scale.y = 0.62;
        g.add(puff);
      }
      const az = viewAz + relAz;
      const ce = Math.cos(el);
      const x = camX + Math.sin(az) * ce * dist;
      const y = camY + Math.sin(el) * dist;
      const z = camZ - Math.cos(az) * ce * dist;
      g.position.set(x, y, z);
      g.rotation.y = -az * 0.6;
      g.scale.setScalar(sc);
      this.scene.add(g);
      this.floaters.push({ obj: g, baseY: y, phase: i * 1.3, amp: 0.2, spin: 0.02 + (i % 3) * 0.01 });
    }
  }

  private disposeRig(): void {
    if (this.rig) {
      this.rig.dispose();
      this.rig = null;
    }
  }

  setHero(charId: string, pop = true): void {
    const hero = HEROES.find((h) => h.char === charId) ?? HEROES[0];
    this.hero = hero;
    this.disposeRig();
    const gltf = this.pack.characters.get(hero.char);
    if (!gltf) return;
    const rig = new CharacterRig(gltf, 2.02);
    rig.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.frustumCulled = false; } });
    rig.root.rotation.y = -0.22;
    rig.play('idle', { loop: true, force: true, fade: 0 });
    this.rig = rig;
    this.rigHolder.add(rig.root);
    this.ringMat.color.set(hero.color);
    if (pop) this.heroShift = 1;
  }

  onResize(aspect: number): void {
    this.aspect = aspect;
    this.camera.aspect = aspect;
    const narrow = aspect < 1.15;
    this.heroShiftTarget = narrow ? 0.85 : 1.0;
    this.applyCamera();
  }

  private applyCamera(): void {
    const narrow = this.aspect < 1.15;
    if (narrow) {
      this.baseCam.set(0.1, 2.75, 8.4);
      this.lookTarget.set(-0.25, 1.75, 0);
    } else {
      this.baseCam.set(-0.35, 2.45, 7.75);
      this.lookTarget.set(-1.35, 1.68, 0);
    }
    // shift hero visually when selecting (brief slide)
    const shiftX = this.heroShift * 0.35;
    this.camera.position.set(this.baseCam.x + this.sway.x, this.baseCam.y + this.sway.y, this.baseCam.z);
    this.camera.lookAt(this.lookTarget.x - shiftX, this.lookTarget.y, this.lookTarget.z);
    if (this.aspect < 1.15) {
      this.camera.fov = 46;
    } else {
      this.camera.fov = 40;
    }
    this.camera.updateProjectionMatrix();
  }

  update(dt: number, time: number): void {
    this.time = time;
    this.sway.set(Math.sin(time * 0.31) * 0.34, Math.sin(time * 0.43) * 0.1, Math.sin(time * 0.21) * 0.12);
    this.heroShift = Math.max(0, this.heroShift - dt * 3.2);
    this.applyCamera();
    if (this.rig) {
      this.rig.update(dt);
      this.rigHolder.position.y = 0.5 + Math.sin(time * 1.6) * 0.015;
    }
    this.island.rotation.y = Math.sin(time * 0.16) * 0.035;
    this.island.position.y = Math.sin(time * 0.55) * 0.075;
    const sky = this.scene.getObjectByName('menuSky') as THREE.Mesh | undefined;
    if (sky) (sky.material as THREE.ShaderMaterial).uniforms.uTime.value = time;
    this.ringMat.opacity = 0.5 + 0.28 * Math.sin(time * 2.2);
    this.haloMat.opacity = 0.86 + 0.1 * Math.sin(time * 0.8);
    for (const f of this.floaters) {
      f.obj.position.y = f.baseY + Math.sin(time * 0.6 + f.phase) * f.amp;
      f.obj.rotation.y += f.spin * dt;
    }
    for (const p of this.petals) {
      p.a += p.speed * dt * 0.7;
      p.y -= dt * (0.22 + p.speed * 0.6);
      if (p.y < -0.1) { p.y = 4.8 + Math.random(); p.a = Math.random() * TAU; }
      const wob = Math.sin(time * 1.7 + p.phase) * 0.35;
      p.mesh.position.set(0.35 + Math.cos(p.a) * (p.r + wob * 0.2), p.y, Math.sin(p.a) * p.r * 0.75);
      p.mesh.rotation.set(time * p.speed * 2 + p.phase, time * 1.1 + p.phase, Math.sin(time + p.phase) * 1.2);
      (p.mesh.material as THREE.MeshBasicMaterial).opacity = clamp(p.y * 0.9, 0.15, 0.9);
    }
    void this.hero;
  }
}
