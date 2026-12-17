import * as THREE from 'three';
import type { Harvestable, World, WorldHit } from './world';
import {
  AMMO_INFO, BUILD_COST, BUILD_ORDER, BUS_ALTITUDE, BUS_SPEED, GRAVITY, HEROES, INITIAL_MATERIALS,
  MATERIAL_INFO, PLAYER_HEIGHT, PLAYER_RADIUS, PLAYER_SPEED, PLAYER_SPRINT, JUMP_SPEED, TOTAL_COMBATANTS, WEAPONS,
  rarityOf, type AmmoType, type BuildPieceType, type MaterialType, type WeaponDef, type WeaponId,
} from './config';
import type { AssetPack } from './assets';
import { createPickaxeModel, createWeaponModel, type WeaponModel } from './assets';
import { CharacterRig, createGlider } from './characters';
import type { AudioEngine } from './audio';
import { Fx } from './fx';
import { Hud } from './hud';
import { icon } from './icons';
import { LootManager, type Chest, type LootItem, type Pickup, type WeaponInstance } from './loot';
import { StormManager } from './storm';
import { BuildManager, type BuildSpec } from './builder';
import { BotManager, type Bot } from './bots';
import { RNG, TAU, clamp, damp, formatTime, lerp } from './utils';

export type GameState = 'bus' | 'skydive' | 'glide' | 'playing' | 'ended';

export interface PlayerState {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  yaw: number;
  pitch: number;
  grounded: boolean;
  hp: number;
  maxHp: number;
  shield: number;
  alive: boolean;
  speedXZ: number;
  bloom: number;
}

export interface GameOptions {
  heroChar: string;
  onEnd?: (won: boolean) => void;
}

const HARVEST_COLORS: Record<MaterialType, string[]> = {
  wood: ['#e8c38d', '#c9975e', '#9a6d3f', '#fff1d6'],
  brick: ['#e07a62', '#b4553f', '#ffb39f', '#f4d2c4'],
  metal: ['#c7d6e6', '#8ea4ba', '#ffffff', '#ffe38c'],
};

export class Game {
  readonly world: World;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly pack: AssetPack;
  readonly audio: AudioEngine;
  readonly hud: Hud;
  readonly fx: Fx;
  readonly loot: LootManager;
  readonly storm: StormManager;
  readonly builder: BuildManager;
  readonly bots: BotManager;
  readonly playerCharId: string;
  readonly heroChar: string;

  state: GameState = 'bus';
  paused = false;
  time = 0;
  matchTime = 0;
  busT = 0;
  busStart = new THREE.Vector3();
  busEnd = new THREE.Vector3();
  busDir = new THREE.Vector3(0, 0, 1);
  busPos = new THREE.Vector3();
  player: PlayerState;
  stats = { eliminations: 0, kills: 0, damage: 0, chests: 0, materials: 0 };

  weapons: (WeaponInstance | null)[] = [null, null, null];
  activeSlot = -1;
  ammo: Record<AmmoType, number> = { light: 0, medium: 0, shells: 0, heavy: 0 };
  shieldCells = 0;
  medkits = 0;
  mats: Record<MaterialType, number> = { ...INITIAL_MATERIALS };

  buildMode = false;
  buildType: BuildPieceType = 'wall';
  buildMaterial: MaterialType = 'wood';

  // transient action state
  private reloading = false;
  private reloadStart = 0;
  private reloadEnd = 0;
  private heal: { kind: 'shield' | 'med'; start: number; end: number } | null = null;
  private meleeUntil = 0;
  private swingT0 = -99;
  private nextSwingAt = 0;
  private nextFireAt = 0;
  private nextPlaceAt = 0;
  private lastPlaceAt = -99;
  private lastShotAt = -99;
  private lastEmptySfx = -99;
  private lastStormToast = -99;
  private lastHurtAt = -99;
  private gunKick = 0;
  private adsT = 0;
  private lmbEdge = false;
  private jumpHeld = false;
  private aimMinT = 3.0;
  private currentSpreadNow = 0;
  private aimEnemy = false;
  private mapOpen = false;
  private outerNear = 0;
  private matchSeed = 1;

  // end state
  private endAt: number | null = null;
  private endWon = false;
  private endDone = false;
  killerName = '';

  // visuals
  private rig: CharacterRig;
  private glider: THREE.Group;
  private gunHolder = new THREE.Group();
  private pickHolder = new THREE.Group();
  private gunModel: THREE.Group | null = null;
  private gunKey = '';
  private dropship: THREE.Group;
  private shipFins: THREE.Object3D[] = [];

  // input
  private canvas: HTMLCanvasElement;
  private keys = new Set<string>();
  private mouse = { left: false, right: false };
  // Touch input (driven by src/touch.ts on touch devices). Keyboard/mouse paths stay unchanged.
  touchInputEnabled = false;
  private touchMove = { x: 0, y: 0 };
  private touchFireHold = false;
  private hadLock = false;
  private fallbackAim = false;
  private lockTimer = 0;
  private pausedAtMs = 0;
  private busLen = 1;
  private shipT = 0;
  private shipPos = new THREE.Vector3();
  private opts: GameOptions;
  private disposed = false;

  private tmp1 = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();
  private tmp3 = new THREE.Vector3();

  constructor(canvas: HTMLCanvasElement, world: World, pack: AssetPack, audio: AudioEngine, hud: Hud, opts: GameOptions) {
    this.canvas = canvas;
    this.world = world;
    this.scene = world.scene;
    this.pack = pack;
    this.audio = audio;
    this.hud = hud;
    this.opts = opts;
    this.playerCharId = opts.heroChar;
    this.heroChar = opts.heroChar;
    this.camera = new THREE.PerspectiveCamera(72, 16 / 9, 0.08, 760);
    this.scene.add(this.camera);

    world.reset();
    this.fx = new Fx(this.scene);
    this.builder = new BuildManager(this.scene, world);
    this.matchSeed = (Math.random() * 0xffffffff) >>> 0;
    this.storm = new StormManager(this.scene, world, this.matchSeed);
    this.player = {
      pos: new THREE.Vector3(0, BUS_ALTITUDE, 0), vel: new THREE.Vector3(), yaw: 0, pitch: -0.3,
      grounded: false, hp: 100, maxHp: 100, shield: 0, alive: true, speedXZ: 0, bloom: 0,
    };
    this.bots = new BotManager(this);
    this.loot = new LootManager(this);

    // player character
    const hero = HEROES.find((h) => h.char === this.heroChar) ?? HEROES[0];
    const gltf = pack.characters.get(this.heroChar) ?? pack.characters.get(HEROES[0].char)!;
    this.rig = new CharacterRig(gltf, 1.86);
    this.rig.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.receiveShadow = false; } });
    this.rig.root.visible = false;
    this.scene.add(this.rig.root);
    this.glider = createGlider(new THREE.Color(hero.color).getHex(), new THREE.Color(hero.color2).getHex());
    this.glider.visible = false;
    this.glider.position.y = 0.18;
    this.rig.root.add(this.glider);
    this.gunHolder.position.set(-0.62, 1.16, 0.4);
    this.rig.root.add(this.gunHolder);
    this.gunHolder.visible = false;
    this.pickHolder.add(createPickaxeModel());
    this.pickHolder.position.set(-0.4, 1.02, 0.3);
    this.pickHolder.rotation.set(0.25, 0.15, 0.32);
    this.pickHolder.visible = false;
    this.rig.root.add(this.pickHolder);

    this.dropship = this.createDropship();
    this.scene.add(this.dropship);

    // storm callbacks
    this.storm.onEvent = (ev) => {
      if (this.state === 'ended') return;
      if (ev === 'shrinkStart') {
        this.hud.showBanner('THE STORM IS CLOSING', 'Move inside the cyan ring', 'storm', 3.2);
        this.audio.sfx('stormWarn', { vol: 0.8 });
      } else if (ev === 'zoneReady') {
        this.hud.showBanner('NEW SAFE ZONE', `Zone ${this.storm.phaseIndex + 1} — the storm eye has moved`, 'info', 2.6);
        this.audio.sfx('stormWarn', { vol: 0.5, rate: 1.15 });
      } else if (ev === 'finalStorm') {
        this.hud.showBanner('FINAL STORM', 'The eye is collapsing. Hold your ground!', 'danger', 3.2);
        this.audio.sfx('stormWarn', { vol: 0.9, rate: 0.85 });
      }
    };
    this.storm.onTick = (dps) => this.onStormTick(dps);

    // HUD map labels + reset
    this.hud.poiList = world.pois.map((p) => ({ name: p.name, x: p.x, z: p.z }));
    this.hud.resetMatchUI();
    this.hud.setHudVisible(true);

    this.pickBusPath();
    this.bindInput();
    this.updateCamera(0.016);
  }

  // ------------------------------------------------------------------ bus route

  private pickBusPath(): void {
    const rng = new RNG(this.matchSeed ^ 0x9e3779b9);
    const a = rng.range(0, TAU);
    const dx = Math.sin(a), dz = Math.cos(a);
    const px = -dz, pz = dx;
    const off = rng.range(-74, 74);
    const cx = px * off, cz = pz * off;
    const half = 208;
    this.busStart.set(cx - dx * half, BUS_ALTITUDE, cz - dz * half);
    this.busEnd.set(cx + dx * half, BUS_ALTITUDE, cz + dz * half);
    this.busDir.set(dx, 0, dz);
    this.busLen = half * 2;
    this.busT = 0;
    this.shipT = 0;
    this.getBusPointAt(0, this.busPos);
    this.player.pos.copy(this.busPos);
    this.player.yaw = Math.atan2(dx, dz);
    this.player.pitch = -0.34;
    this.state = 'bus';
  }

  getBusPointAt(t: number, out: THREE.Vector3): THREE.Vector3 {
    return out.set(lerp(this.busStart.x, this.busEnd.x, t), BUS_ALTITUDE, lerp(this.busStart.z, this.busEnd.z, t));
  }

  get playerSpeedXZ(): number {
    return this.player.speedXZ;
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }
  // ------------------------------------------------------------------ input

  private bindInput(): void {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('mousemove', this.onMouseMove);
    this.canvas.addEventListener('mousedown', this.onMouseDown);
    this.canvas.addEventListener('contextmenu', this.onContextMenu);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
  }

  private unbindInput(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('mousemove', this.onMouseMove);
    this.canvas.removeEventListener('mousedown', this.onMouseDown);
    this.canvas.removeEventListener('contextmenu', this.onContextMenu);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
  }

  private onContextMenu = (e: Event): void => { e.preventDefault(); };

  private onBlur = (): void => {
    this.keys.clear();
    this.mouse.left = false;
    this.mouse.right = false;
    this.lmbEdge = false;
    this.clearTouchState();
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    const code = e.code;
    if (this.paused) {
      // Ignore the same Escape press that just exited pointer lock and opened the pause menu.
      if (code === 'Escape' && performance.now() - this.pausedAtMs > 250) this.resume();
      return;
    }
    if (this.state === 'ended') return;
    this.keys.add(code);
    const repeat = e.repeat;
    if (code === 'Space' || code === 'Tab' || code.startsWith('Arrow')) e.preventDefault();
    switch (code) {
      case 'Space':
        if (repeat) break;
        if (this.state === 'bus') { this.dropFromBus(); }
        else if (this.state === 'skydive') { this.deployGlider(); }
        break;
      case 'KeyE':
        if (repeat) break;
        if (this.state === 'bus') this.dropFromBus();
        else if (this.state === 'playing') this.doInteract();
        break;
      case 'KeyQ':
        if (!repeat && this.state === 'playing') this.setBuildMode(!this.buildMode);
        break;
      case 'KeyR':
        if (!repeat && this.state === 'playing') this.manualReload();
        break;
      case 'KeyF':
        if (!repeat && this.state === 'playing') {
          if (this.buildMode) { this.setBuildMode(false); this.selectSlot(-1); }
          else this.selectSlot(-1);
        }
        break;
      case 'KeyT':
        if (!repeat && this.state === 'playing' && this.buildMode) {
          this.buildMaterial = this.builder.cycleMaterial();
          this.audio.sfx('click', { vol: 0.6 });
        }
        break;
      case 'KeyH':
        if (!repeat && this.state === 'playing') this.tryHeal();
        break;
      case 'KeyM':
      case 'Tab':
        if (!repeat) {
          this.mapOpen = !this.mapOpen;
          this.hud.setMapOverlay(this.mapOpen);
          this.audio.sfx('click', { vol: 0.4 });
        }
        break;
      case 'Escape':
        if (!this.hadLock) this.setPaused(true);
        break;
      case 'Digit1': case 'Digit2': case 'Digit3': case 'Digit4':
        if (!repeat && this.state === 'playing') this.handleDigit(Number(code.slice(5)));
        break;
      default:
        break;
    }
  };

  private handleDigit(n: number): void {
    if (this.heal) return;
    if (this.buildMode) {
      const type = BUILD_ORDER[n - 1];
      if (type) {
        this.buildType = type;
        this.audio.sfx('click', { vol: 0.5 });
      }
      return;
    }
    if (n === 4) this.tryHeal();
    else this.selectSlot(n - 1);
  }

  private onMouseDown = (e: MouseEvent): void => {
    if (this.touchInputEnabled || this.state === 'ended' || this.paused) return;
    if (e.button === 0) {
      this.mouse.left = true;
      this.lmbEdge = true;
      this.tryPointerLock();
    } else if (e.button === 2) {
      this.mouse.right = true;
    }
  };

  private onMouseUp = (e: MouseEvent): void => {
    if (e.button === 0) this.mouse.left = false;
    else if (e.button === 2) this.mouse.right = false;
  };

  private onMouseMove = (e: MouseEvent): void => {
    if (this.touchInputEnabled || this.paused || this.state === 'ended' || this.state === 'bus') return;
    const locked = document.pointerLockElement === this.canvas;
    if (!locked && !this.fallbackAim) return;
    this.applyLook(e.movementX, e.movementY);
  };

  /** Shared look math for mouse movement and touch drags. dx/dy are in pixels. */
  private applyLook(dx: number, dy: number): void {
    const scope = this.isScoped();
    const ads = this.mouse.right && this.activeSlot >= 0 && !this.buildMode;
    const adsScale = scope ? 0.4 : ads ? 0.7 : 1;
    const airScale = this.state === 'playing' ? 1 : 0.85;
    const sens = 0.0023 * adsScale * airScale;
    this.player.yaw -= dx * sens;
    this.player.pitch = clamp(this.player.pitch - dy * sens, this.state === 'playing' ? -1.38 : -0.88, this.state === 'playing' ? 1.38 : 0.42);
  }

  // ------------------------------------------------------------------ pointer lock / pause

  private onPointerLockChange = (): void => {
    const locked = document.pointerLockElement === this.canvas;
    if (locked) {
      this.hadLock = true;
      this.fallbackAim = false;
      if (this.paused) {
        this.paused = false;
        this.hud.setPaused(false, true);
      }
    } else if (this.hadLock && !this.paused && this.state !== 'ended') {
      this.setPaused(true);
    }
  };

  private tryPointerLock(): void {
    if (this.touchInputEnabled || document.pointerLockElement === this.canvas) return;
    try {
      const req = this.canvas.requestPointerLock() as unknown;
      if (req && typeof (req as Promise<void>).catch === 'function') {
        (req as Promise<void>).catch(() => { if (!this.hadLock) this.fallbackAim = true; });
      }
    } catch {
      if (!this.hadLock) this.fallbackAim = true;
    }
    window.clearTimeout(this.lockTimer);
    this.lockTimer = window.setTimeout(() => {
      if (document.pointerLockElement !== this.canvas && this.state !== 'ended' && !this.paused) this.fallbackAim = true;
    }, 320);
  }

  private releasePointer(): void {
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
  }

  setPaused(p: boolean): void {
    if (this.state === 'ended' && p) return;
    this.paused = p;
    this.keys.clear();
    this.mouse.left = false;
    this.mouse.right = false;
    this.lmbEdge = false;
    this.clearTouchState();
    this.hud.setPaused(p, true);
    if (p) {
      this.pausedAtMs = performance.now();
      this.mapOpen = false;
      this.hud.setMapOverlay(false);
      this.hud.setScope(false);
      this.audio.setWind(0);
      this.audio.setStorm(0);
      if (document.pointerLockElement === this.canvas) document.exitPointerLock();
    }
  }

  resume(): void {
    if (this.state === 'ended') return;
    this.paused = false;
    this.hud.setPaused(false, true);
    this.audio.sfx('click', { vol: 0.7 });
    this.tryPointerLock();
  }

  isScoped(): boolean {
    if (this.state !== 'playing' || this.paused || !this.mouse.right || this.buildMode || this.heal) return false;
    if (this.activeSlot < 0) return false;
    const w = this.weapons[this.activeSlot];
    return !!w && WEAPONS[w.defId].scope === true && this.player.alive;
  }

  // ------------------------------------------------------------------ touch input API (src/touch.ts)

  /** Called by TouchControls when a touch device is active. Desktop input is untouched. */
  setTouchInputEnabled(on: boolean): void {
    if (this.touchInputEnabled === on) return;
    this.touchInputEnabled = on;
    if (!on) this.clearTouchState();
  }

  private clearTouchState(): void {
    this.touchMove.x = 0;
    this.touchMove.y = 0;
    this.touchFireHold = false;
  }

  /** Analog joystick vector: x = strafe right, y = forward, each in [-1, 1]. */
  setTouchMove(x: number, y: number): void {
    if (!this.touchInputEnabled) return;
    this.touchMove.x = clamp(x, -1, 1);
    this.touchMove.y = clamp(y, -1, 1);
  }

  /** Drag-to-look delta in screen pixels. */
  addTouchLook(dx: number, dy: number): void {
    if (!this.touchInputEnabled || this.paused || this.state === 'ended' || this.state === 'bus') return;
    this.applyLook(dx * 1.45, dy * 1.45);
  }

  /** Hold buttons: fire (LMB), aim (RMB), jump (Space: drop, glider, jump, fast glide). */
  setTouchButton(name: 'fire' | 'aim' | 'jump', down: boolean): void {
    if (!this.touchInputEnabled) return;
    if (!down) {
      if (name === 'fire') { this.mouse.left = false; this.touchFireHold = false; }
      else if (name === 'aim') this.mouse.right = false;
      else this.keys.delete('Space');
      return;
    }
    if (this.paused || this.state === 'ended') return;
    if (name === 'fire') {
      this.mouse.left = true;
      this.touchFireHold = true;
      this.lmbEdge = true;
    } else if (name === 'aim') {
      this.mouse.right = true;
    } else {
      this.keys.add('Space');
      if (this.state === 'bus') this.dropFromBus();
      else if (this.state === 'skydive') this.deployGlider();
    }
  }

  /** One-shot touch actions. */
  touchPress(name: 'interact' | 'build' | 'heal' | 'reload' | 'swap' | 'map' | 'pause' | 'material'): void {
    if (!this.touchInputEnabled) return;
    if (name === 'pause') {
      if (this.state !== 'ended' && !this.paused) this.setPaused(true);
      return;
    }
    if (this.paused || this.state === 'ended') return;
    switch (name) {
      case 'interact':
        if (this.state === 'bus') this.dropFromBus();
        else if (this.state === 'playing') this.doInteract();
        break;
      case 'build':
        if (this.state === 'playing') this.setBuildMode(!this.buildMode);
        break;
      case 'heal':
        if (this.state === 'playing') this.tryHeal();
        break;
      case 'reload':
        if (this.state === 'playing') this.manualReload();
        break;
      case 'swap':
        this.touchCycleSlot();
        break;
      case 'map':
        this.mapOpen = !this.mapOpen;
        this.hud.setMapOverlay(this.mapOpen);
        this.audio.sfx('click', { vol: 0.4 });
        break;
      case 'material':
        if (this.state === 'playing' && this.buildMode) {
          this.buildMaterial = this.builder.cycleMaterial();
          this.audio.sfx('click', { vol: 0.6 });
        }
        break;
      default:
        break;
    }
  }

  /** Tap on a hotbar slot: weapons 0-2, pickaxe 3, heal 4; build pieces 0-3 in build mode. */
  touchHotbar(index: number): void {
    if (!this.touchInputEnabled || this.paused || this.state !== 'playing' || !this.player.alive || this.heal) return;
    if (this.buildMode) {
      if (index >= 0 && index < 4) this.handleDigit(index + 1);
      return;
    }
    if (index >= 0 && index <= 2) this.selectSlot(index);
    else if (index === 3) this.selectSlot(-1);
    else if (index === 4) this.tryHeal();
  }

  private touchCycleSlot(): void {
    if (this.state !== 'playing' || !this.player.alive || this.heal) return;
    if (this.buildMode) { this.setBuildMode(false); return; }
    const order = [-1, 0, 1, 2].filter((s) => s === -1 || !!this.weapons[s]);
    const cur = order.indexOf(this.activeSlot);
    this.selectSlot(order[(cur + 1) % order.length]);
  }
  // ------------------------------------------------------------------ main loop

  update(dt: number): void {
    if (this.disposed || this.paused) return;
    dt = Math.min(dt, 0.05);
    this.time += dt;
    if (this.state !== 'ended') this.matchTime += dt;
    const t = this.time;

    if (this.state === 'bus') {
      this.busT += (dt * BUS_SPEED) / this.busLen;
      this.getBusPointAt(this.busT, this.busPos);
      this.player.pos.copy(this.busPos);
      this.player.speedXZ = 0;
      if (this.busT >= 0.965) this.dropFromBus();
      this.shipT = this.busT;
    } else {
      // The Drop Liner keeps flying after the jump.
      this.shipT += (dt * BUS_SPEED) / this.busLen;
      // Keep the drop timeline running so bots with later jump times still leave the ship.
      if (this.busT < 1) this.busT = Math.min(1, this.busT + (dt * BUS_SPEED) / this.busLen);
    }
    this.updateDropship(t);

    if (this.state === 'skydive') this.updateSkydive(dt);
    else if (this.state === 'glide') this.updateGlide(dt);
    else if (this.state === 'playing') this.updatePlaying(dt);

    this.bots.update(dt, t);
    this.loot.update(dt, t);
    if (this.state !== 'ended') this.storm.update(dt, t);
    this.fx.update(dt);
    this.world.update(dt, t, this.player.pos);

    this.updateCamera(dt);
    this.updatePlayerVisual(dt);
    this.updateHud();
    this.updateEnd(t);
    this.lmbEdge = false;
  }

  // ------------------------------------------------------------------ drop / air phases

  dropFromBus(): void {
    if (this.state !== 'bus') return;
    this.state = 'skydive';
    this.getBusPointAt(Math.min(this.busT, 1), this.busPos);
    const p = this.player;
    p.pos.copy(this.busPos);
    p.pos.y -= 1.4;
    p.vel.set(this.busDir.x * 8, -7, this.busDir.z * 8);
    p.yaw = Math.atan2(this.busDir.x, this.busDir.z);
    p.pitch = -0.42;
    p.grounded = false;
    this.mapOpen = false;
    this.hud.setMapOverlay(false);
    this.rig.root.visible = true;
    this.rig.root.position.copy(p.pos);
    this.rig.root.rotation.set(0, p.yaw, 0);
    this.glider.visible = false;
    this.gunHolder.visible = false;
    this.pickHolder.visible = false;
    this.rig.play('sprint', { loop: true, force: true, fade: 0, timeScale: 1.5 });
    this.audio.sfx('glider', { vol: 0.55, rate: 1.3 });
    this.hadLock = this.hadLock || document.pointerLockElement === this.canvas;
  }

  private airMoveDir(): { x: number; z: number; has: boolean } {
    const ix = clamp((this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) - (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0) + this.touchMove.x, -1, 1);
    const iz = clamp((this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) - (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0) + this.touchMove.y, -1, 1);
    const yaw = this.player.yaw;
    const fx = Math.sin(yaw), fz = Math.cos(yaw), rx = -Math.cos(yaw), rz = Math.sin(yaw);
    let mx = fx * iz + rx * ix, mz = fz * iz + rz * ix;
    const l = Math.hypot(mx, mz);
    if (l > 0.001) { mx /= l; mz /= l; }
    return { x: mx, z: mz, has: l > 0.05 };
  }

  private updateSkydive(dt: number): void {
    const p = this.player;
    const dir = this.airMoveDir();
    const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
    p.vel.x = damp(p.vel.x, dir.has ? dir.x * 16.5 : fx * 5.0, 2.3, dt);
    p.vel.z = damp(p.vel.z, dir.has ? dir.z * 16.5 : fz * 5.0, 2.3, dt);
    p.vel.y = damp(p.vel.y, dir.has ? -23.5 : -19.0, 1.5, dt);
    p.pos.addScaledVector(p.vel, dt);
    const rr = Math.hypot(p.pos.x, p.pos.z);
    if (rr > 232) { p.pos.x *= 232 / rr; p.pos.z *= 232 / rr; }
    p.speedXZ = Math.hypot(p.vel.x, p.vel.z);
    const ground = this.world.supportHeight(p.pos.x, p.pos.z, p.pos.y + 0.3);
    const agl = p.pos.y - ground;
    if (agl <= 23) { this.deployGlider(); return; }
    if (agl <= 0.05) this.landAt(ground);
  }

  deployGlider(): void {
    if (this.state !== 'skydive') return;
    this.state = 'glide';
    const p = this.player;
    p.vel.y = Math.max(p.vel.y, -7.5);
    this.glider.visible = true;
    this.rig.play('holding-both', { loop: true, force: true, fade: 0.18 });
    this.audio.sfx('glider', { vol: 0.75 });
    this.fx.burst({ x: p.pos.x, y: p.pos.y + 1.2, z: p.pos.z }, { count: 8, colors: ['#ffffff', '#bfe9ff'], speed: [2, 4], size: [0.06, 0.12], life: [0.2, 0.4], gravity: 0, up: 0.5 });
  }

  private updateGlide(dt: number): void {
    const p = this.player;
    const dir = this.airMoveDir();
    const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
    const sp = dir.has ? 12 : 4.5;
    p.vel.x = damp(p.vel.x, (dir.has ? dir.x : fx) * sp, 2.8, dt);
    p.vel.z = damp(p.vel.z, (dir.has ? dir.z : fz) * sp, 2.8, dt);
    p.vel.y = damp(p.vel.y, this.keys.has('Space') ? -13.5 : -6.4, 4.5, dt);
    p.pos.addScaledVector(p.vel, dt);
    const rr = Math.hypot(p.pos.x, p.pos.z);
    if (rr > 230) { p.pos.x *= 230 / rr; p.pos.z *= 230 / rr; }
    p.speedXZ = Math.hypot(p.vel.x, p.vel.z);
    const ground = this.world.supportHeight(p.pos.x, p.pos.z, p.pos.y + 0.3);
    if (p.pos.y - ground <= 0.06) this.landAt(ground);
  }

  private landAt(ground: number): void {
    const p = this.player;
    p.pos.y = ground;
    p.vel.set(0, 0, 0);
    p.grounded = true;
    p.speedXZ = 0;
    this.state = 'playing';
    this.glider.visible = false;
    this.rig.root.position.copy(p.pos);
    // A Space press held to speed up the glide must not trigger a jump on touchdown.
    this.jumpHeld = this.keys.has('Space');
    p.pitch = clamp(p.pitch, -0.22, 0.3);
    this.rig.play('holding-right', { loop: true, force: true, fade: 0.15 });
    this.audio.sfx('land', { vol: 0.8 });
    this.fx.burst({ x: p.pos.x, y: p.pos.y + 0.12, z: p.pos.z }, { count: 12, colors: ['#eadfc4', '#d8c9a8', '#ffffff'], speed: [1.5, 3.4], size: [0.07, 0.16], life: [0.25, 0.5], gravity: -5, up: 1.4 });
    const poi = this.world.getPoi(p.pos.x, p.pos.z);
    this.hud.showBanner(poi ? poi.name.toUpperCase() : 'ISLAND LANDING', poi ? poi.blurb : 'Loot up and stay inside the safe zone', 'info', 2.8);
    this.bots.assignHunters(p.pos);
  }
  // ------------------------------------------------------------------ camera & player visuals

  private updateCamera(dt: number): void {
    const p = this.player;
    const cam = this.camera;
    if (this.state === 'bus') {
      const by = Math.atan2(this.busDir.x, this.busDir.z);
      const rx = -Math.cos(by), rz = Math.sin(by);
      const bp = this.busPos;
      this.tmp1.set(bp.x - this.busDir.x * 20 + rx * 9, bp.y + 8.5, bp.z - this.busDir.z * 20 + rz * 9);
      this.tmp2.set(bp.x + this.busDir.x * 13, bp.y - 7.5, bp.z + this.busDir.z * 13);
      cam.position.copy(this.tmp1);
      cam.lookAt(this.tmp2);
      cam.fov = damp(cam.fov, 64, 4, Math.max(dt, 0.001));
      cam.updateProjectionMatrix();
      cam.updateMatrixWorld(true);
      this.aimMinT = 4;
      return;
    }
    const playing = this.state === 'playing';
    const ended = this.state === 'ended';
    const w = playing && this.activeSlot >= 0 ? this.weapons[this.activeSlot] : null;
    const def = w ? WEAPONS[w.defId] : null;
    const ads = playing && this.mouse.right && !!def && !this.buildMode && !this.heal && p.alive;
    const scope = ads && !!def && def.scope === true;
    let dist: number, shoulder: number, height: number, fovT: number;
    if (ended) {
      dist = 7.0; shoulder = 1.2; height = 2.6; fovT = 70;
    } else if (!playing) {
      if (this.state === 'skydive') {
        dist = 4.2; shoulder = 0.9; height = 1.85; fovT = 80;
      } else {
        dist = 5.4; shoulder = 0.95; height = 1.5; fovT = 80;
      }
    } else if (ads && def) {
      dist = scope ? 1.5 : 3.8;
      shoulder = scope ? 0.5 : 1.2;
      height = scope ? 1.62 : 1.76;
      fovT = def.adsFov;
    } else {
      dist = 4.9; shoulder = 0.84; height = 1.62;
      fovT = 78 + (p.grounded && p.speedXZ > 6.8 ? 3 : 0);
    }
    const cp = Math.cos(p.pitch), sp = Math.sin(p.pitch);
    const fx = Math.sin(p.yaw) * cp, fy = sp, fz = Math.cos(p.yaw) * cp;
    const rx = -Math.cos(p.yaw), rz = Math.sin(p.yaw);
    const px = p.pos.x + rx * shoulder, py = p.pos.y + height, pz = p.pos.z + rz * shoulder;
    let cx = px - fx * dist, cy = py - fy * dist, cz = pz - fz * dist;
    const floor = this.world.heightAt(cx, cz) + 0.45;
    if (cy < floor) cy = floor;
    cam.position.set(cx, cy, cz);
    cam.lookAt(px + fx * 20, py + fy * 20, pz + fz * 20);
    const fovNow = damp(cam.fov, fovT, 13, Math.max(dt, 0.001));
    if (Math.abs(fovNow - cam.fov) > 0.001) {
      cam.fov = fovNow;
    }
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
    this.aimMinT = Math.hypot(px - cx, py - cy, pz - cz) + 0.25;
  }

  private updatePlayerVisual(dt: number): void {
    const p = this.player, rig = this.rig, t = this.time;
    if (this.state === 'bus') {
      rig.root.visible = false;
      this.glider.visible = false;
      return;
    }
    rig.root.visible = true;
    rig.root.position.copy(p.pos);
    rig.root.rotation.set(0, p.yaw, 0);
    const lean = this.state === 'skydive' ? 0.95 : this.state === 'glide' ? 0.16 : 0;
    rig.visual.rotation.x = damp(rig.visual.rotation.x, lean, 8, dt);

    const speed = p.speedXZ;
    const sprinting = speed > 6.8;
    if (this.state === 'skydive') {
      this.glider.visible = false;
      rig.play('sprint', { loop: true, timeScale: 1.75, fade: 0.15 });
    } else if (this.state === 'glide') {
      this.glider.visible = true;
      this.glider.position.y = 0.2 + Math.sin(t * 2.2) * 0.05;
      rig.play('holding-both', { loop: true, fade: 0.15 });
    } else if (!p.alive) {
      if (rig.currentName !== 'die') rig.play('die', { loop: false, clamp: true, force: true, fade: 0.08 });
    } else if (this.heal) {
      rig.play('interact-right', { loop: true, fade: 0.14, timeScale: 1.0 });
    } else if (t < this.meleeUntil) {
      // melee swing clip is playing
    } else if (this.buildMode) {
      if (speed > 0.6) rig.play(sprinting ? 'sprint' : 'walk', { loop: true, fade: 0.14, timeScale: sprinting ? 1.1 : clamp(speed / 4.6, 0.8, 1.3) });
      else rig.play('holding-both', { loop: true, fade: 0.14 });
    } else if (this.activeSlot === -1) {
      if (speed > 0.6) rig.play(sprinting ? 'sprint' : 'walk', { loop: true, fade: 0.14, timeScale: sprinting ? 1.12 : clamp(speed / 4.8, 0.8, 1.3) });
      else rig.play('idle', { loop: true, fade: 0.18 });
    } else if (t - this.lastShotAt < 0.32) {
      rig.play('holding-right-shoot', { loop: true, fade: 0.05 });
    } else if (speed > 0.6) {
      rig.play(sprinting ? 'sprint' : 'walk', { loop: true, fade: 0.14, timeScale: sprinting ? 1.05 : clamp(speed / 4.8, 0.8, 1.25) });
    } else {
      rig.play('holding-right', { loop: true, fade: 0.16 });
    }
    rig.update(dt);
    // The sniper scope gives a clean zoomed view without the character in the way.
    if (this.isScoped()) rig.root.visible = false;

    const canHold = this.state === 'playing' || (this.state === 'ended' && p.alive);
    const showGun = canHold && p.alive && !this.buildMode && !this.heal && this.activeSlot >= 0 && !!this.weapons[this.activeSlot];
    const showPick = canHold && p.alive && !this.heal && (this.buildMode || this.activeSlot === -1);
    this.gunHolder.visible = showGun;
    this.pickHolder.visible = showPick;
    this.gunKick = Math.max(0, this.gunKick - dt * 7.5);
    if (showGun) {
      const adsTarget = this.mouse.right ? 1 : 0;
      this.adsT = damp(this.adsT, adsTarget, 13, dt);
      const bob = p.grounded && speed > 0.8 ? Math.sin(t * (sprinting ? 12 : 9)) * 0.012 : 0;
      this.gunHolder.position.set(lerp(-0.62, -0.28, this.adsT), lerp(1.16, 1.32, this.adsT) + bob, lerp(0.4, 0.6, this.adsT) - this.gunKick * 0.09);
      this.gunHolder.rotation.set(-p.pitch * 0.55 - this.gunKick * 0.3, lerp(-0.52, -0.05, this.adsT), 0);
    } else {
      this.adsT = damp(this.adsT, 0, 13, dt);
    }
    if (showPick) {
      const st = clamp((t - this.swingT0) / 0.32, 0, 1);
      const swing = t - this.swingT0 < 0.38 ? Math.sin(st * Math.PI) : 0;
      const hammer = this.buildMode && t - this.lastPlaceAt < 0.25 ? Math.sin(clamp((t - this.lastPlaceAt) / 0.22, 0, 1) * Math.PI) : 0;
      const sw = Math.max(swing, hammer);
      this.pickHolder.position.set(-0.4, 1.02 + sw * 0.05, 0.3);
      this.pickHolder.rotation.set(0.28 + sw * 1.25, 0.15, 0.32 - sw * 0.22);
    }
  }

  private updateDropship(t: number): void {
    const ship = this.dropship;
    const visible = this.shipT < 1.02;
    ship.visible = visible;
    if (!visible) return;
    this.getBusPointAt(clamp(this.shipT, 0, 1), this.shipPos);
    const yaw = Math.atan2(this.busDir.x, this.busDir.z);
    ship.position.set(this.shipPos.x, this.shipPos.y + Math.sin(t * 1.8) * 0.35, this.shipPos.z);
    ship.rotation.set(Math.sin(t * 1.1) * 0.02, yaw, Math.sin(t * 0.8) * 0.04);
    for (let i = 0; i < this.shipFins.length; i++) {
      this.shipFins[i].rotation.z = (i % 2 === 0 ? 1 : -1) * (0.28 + Math.sin(t * 2 + i) * 0.05);
    }
  }
  // ------------------------------------------------------------------ grounded player update

  private updatePlaying(dt: number): void {
    const p = this.player;
    const t = this.time;
    const k = this.keys;

    // heal completion
    if (this.heal && t >= this.heal.end) {
      const kind = this.heal.kind;
      this.heal = null;
      if (kind === 'shield') {
        p.shield = Math.min(100, p.shield + 25);
        this.hud.floatText(this.tmp3.set(p.pos.x, p.pos.y + 2.05, p.pos.z), this.camera, '+25 SHIELD', 'gain-heal', '#7fe9ff', 19);
      } else {
        p.hp = Math.min(p.maxHp, p.hp + 50);
        this.hud.floatText(this.tmp3.set(p.pos.x, p.pos.y + 2.05, p.pos.z), this.camera, '+50 HEALTH', 'gain-heal', '#8df08d', 19);
      }
      this.audio.sfx('healDone', { vol: 0.75 });
      this.fx.burst({ x: p.pos.x, y: p.pos.y + 1.2, z: p.pos.z }, { count: 12, colors: ['#8df08d', '#7fe9ff', '#ffffff'], speed: [0.8, 2.0], size: [0.06, 0.12], life: [0.35, 0.7], gravity: 1.2, up: 1.6 });
    }

    // reload completion
    if (this.reloading && t >= this.reloadEnd) {
      const w = this.activeSlot >= 0 ? this.weapons[this.activeSlot] : null;
      if (w) {
        const def = WEAPONS[w.defId];
        const take = Math.min(def.mag - w.mag, this.ammo[def.ammo]);
        w.mag += take;
        this.ammo[def.ammo] -= take;
        this.audio.sfx('equip', { vol: 0.5, rate: 1.15 });
      }
      this.reloading = false;
    }

    // movement (keyboard + touch joystick)
    const ix = clamp((k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0) + this.touchMove.x, -1, 1);
    const iz = clamp((k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0) + this.touchMove.y, -1, 1);
    const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw), rx = -Math.cos(p.yaw), rz = Math.sin(p.yaw);
    let mx = fx * iz + rx * ix, mz = fz * iz + rz * ix;
    const ml = Math.hypot(mx, mz);
    if (ml > 1) { mx /= ml; mz /= ml; }
    const ads = this.mouse.right && this.activeSlot >= 0 && !this.buildMode && !this.heal;
    const sprint = (k.has('ShiftLeft') || k.has('ShiftRight') || this.touchMove.y > 0.86) && iz > 0 && !ads && !this.heal;
    let maxSpeed = sprint ? PLAYER_SPRINT : PLAYER_SPEED;
    if (ads) maxSpeed *= 0.62;
    if (this.heal) maxSpeed = 3.1;
    if (this.buildMode) maxSpeed = Math.min(maxSpeed, 5.8);
    const terrainH = this.world.heightAt(p.pos.x, p.pos.z);
    if (terrainH < -0.3 && p.pos.y < 0.25) maxSpeed *= 0.66;
    // Keep sprint momentum through a jump; air control can only add speed up to the current momentum.
    if (!p.grounded) maxSpeed = Math.min(maxSpeed, Math.max(6.2, Math.hypot(p.vel.x, p.vel.z)));
    const accel = p.grounded ? 14 : 4.5;
    p.vel.x = damp(p.vel.x, mx * maxSpeed, accel, dt);
    p.vel.z = damp(p.vel.z, mz * maxSpeed, accel, dt);

    // jump
    const space = k.has('Space');
    // Gate jumping on the player's feet height, not the terrain below (piers and platforms over water must allow jumps).
    if (space && !this.jumpHeld && p.grounded && !this.heal && p.pos.y > -0.55) {
      p.vel.y = JUMP_SPEED;
      p.grounded = false;
      this.audio.sfx('jump', { vol: 0.45 });
    }
    this.jumpHeld = space;

    // horizontal move + collisions
    p.pos.x += p.vel.x * dt;
    p.pos.z += p.vel.z * dt;
    this.world.resolveMovement(p.pos, PLAYER_RADIUS, PLAYER_HEIGHT, p.pos.y, 0.55);

    // vertical motion
    p.vel.y -= GRAVITY * dt;
    const limit = p.pos.y + (p.grounded ? 0.42 : 0.12);
    const sup = this.world.supportHeight(p.pos.x, p.pos.z, limit);
    const newY = p.pos.y + p.vel.y * dt;
    if (p.vel.y <= 0 && newY <= sup + 0.001) {
      if (!p.grounded && p.vel.y < -11) {
        this.audio.sfx('land', { vol: clamp(-p.vel.y / 26, 0.3, 0.85) });
        this.fx.burst({ x: p.pos.x, y: sup + 0.1, z: p.pos.z }, { count: 6, colors: ['#eadfc4', '#d8c9a8'], speed: [1, 2.6], size: [0.06, 0.13], life: [0.2, 0.4], gravity: -5, up: 1.0 });
      }
      p.pos.y = sup;
      p.vel.y = 0;
      p.grounded = true;
    } else {
      p.pos.y = newY;
      p.grounded = false;
    }
    p.speedXZ = Math.hypot(p.vel.x, p.vel.z);
    p.bloom = Math.max(0, p.bloom - dt * (0.1 + p.bloom * 1.8));

    // actions
    if (this.buildMode) {
      this.updateBuildMode(dt);
    } else if (this.activeSlot === -1) {
      if ((this.lmbEdge || this.touchFireHold) && !this.heal && t >= this.nextSwingAt) this.doPickaxeSwing();
    } else {
      const w = this.weapons[this.activeSlot];
      if (w) {
        const def = WEAPONS[w.defId];
        // Touch FIRE repeats semi-auto weapons at their fire rate while held.
        const trigger = def.auto ? this.mouse.left : (this.lmbEdge || this.touchFireHold);
        if (trigger && !this.heal && !this.reloading && t >= this.nextFireAt) {
          if (w.mag <= 0) {
            if (this.ammo[def.ammo] > 0) {
              this.beginReload(false);
            } else if (t - this.lastEmptySfx > 0.28) {
              this.audio.sfx('empty', { vol: 0.6 });
              this.lastEmptySfx = t;
              this.hud.toast(`No ${AMMO_INFO[def.ammo].name}`, '#ffb3b3');
            }
          } else {
            this.fireShot(w, def, ads);
            this.nextFireAt = t + 1 / def.fireRate;
          }
        }
      }
    }
  }
  // ------------------------------------------------------------------ aiming & shooting

  private lookDir(out = new THREE.Vector3()): THREE.Vector3 {
    const cp = Math.cos(this.player.pitch);
    return out.set(Math.sin(this.player.yaw) * cp, Math.sin(this.player.pitch), Math.cos(this.player.yaw) * cp);
  }

  private randomizeDir(dir: THREE.Vector3, spread: number): THREE.Vector3 {
    const out = new THREE.Vector3().copy(dir);
    if (spread <= 0) return out.normalize();
    const up = new THREE.Vector3(0, 1, 0);
    const right = new THREE.Vector3().crossVectors(dir, up);
    if (right.lengthSq() < 1e-5) right.set(1, 0, 0);
    right.normalize();
    const up2 = new THREE.Vector3().crossVectors(right, dir).normalize();
    const a = Math.random() * TAU;
    const r = Math.sqrt(Math.random()) * spread;
    out.addScaledVector(right, Math.cos(a) * r).addScaledVector(up2, Math.sin(a) * r);
    return out.normalize();
  }

  private currentSpread(def: WeaponDef, ads: boolean): number {
    const p = this.player;
    let s = (ads ? def.adsSpread : def.spread) + p.bloom;
    if (!ads) s += (p.speedXZ / PLAYER_SPRINT) * def.spread * 0.9;
    if (!p.grounded) s += 0.022;
    return s;
  }

  private fireShot(w: WeaponInstance, def: WeaponDef, ads: boolean): void {
    const p = this.player;
    const t = this.time;
    w.mag--;
    const spread = this.currentSpread(def, ads);
    const baseDir = this.lookDir(new THREE.Vector3());
    const origin = this.camera.position.clone();
    const minT = Math.max(0.6, this.aimMinT);
    const far = def.range + minT;
    const rx = -Math.cos(p.yaw), rz = Math.sin(p.yaw);
    const muzzle = origin.clone().addScaledVector(baseDir, minT + 0.25);
    muzzle.x += rx * 0.24;
    muzzle.z += rz * 0.24;
    muzzle.y -= 0.16;
    const mult = rarityOf(w.rarity).mult;
    let anyHit = false, anyHead = false, anyKill = false;
    const tmpDir = new THREE.Vector3();
    const end = new THREE.Vector3();
    const startPos = p.pos;

    for (let i = 0; i < def.pellets; i++) {
      tmpDir.copy(this.randomizeDir(baseDir, spread));
      const bHit = this.bots.raycastBots(origin, tmpDir, far);
      const validB = bHit && bHit.distance >= minT ? bHit : null;
      const wRaw = this.world.raycastWorld(origin, tmpDir, far, { harvest: false, terrain: true });
      const validW: WorldHit | null = wRaw && wRaw.distance >= minT ? wRaw : null;
      let hitPoint: THREE.Vector3 | null = null;

      if (validB && (!validW || validB.distance < validW.distance)) {
        end.copy(origin).addScaledVector(tmpDir, validB.distance);
        hitPoint = end;
        const bot = validB.bot;
        if (bot.alive) {
          const distFromPlayer = Math.max(0, validB.distance - minT + 0.8);
          let dmg = def.damage * mult * (validB.headshot ? def.headMult : 1);
          if (def.id === 'shotgun') {
            dmg *= lerp(1, 0.22, clamp((distFromPlayer - def.range * 0.3) / (def.range * 0.7), 0, 1));
          } else {
            dmg *= lerp(1, 0.68, clamp((distFromPlayer - def.range * 0.55) / (def.range * 0.45), 0, 1));
          }
          void startPos;
          const actual = this.bots.damageBot(bot, dmg, 'player', { head: validB.headshot, weaponName: def.name });
          this.stats.damage += actual;
          this.hud.damageNumber(this.tmp1.copy(end).setY(end.y + 0.28), this.camera, Math.max(1, dmg), { head: validB.headshot });
          this.fx.burst({ x: end.x, y: end.y, z: end.z }, {
            count: validB.headshot ? 8 : 5, colors: validB.headshot ? ['#ffd23f', '#ffffff', '#ff8a5c'] : ['#ff8a5c', '#ffffff', '#ffd23f'],
            speed: [2, 5.5], size: [0.05, 0.11], life: [0.16, 0.38], gravity: -8, up: 1.0,
          });
          anyHit = true;
          if (validB.headshot) anyHead = true;
          if (!bot.alive) anyKill = true;
        }
      } else if (validW) {
        end.copy(validW.point);
        hitPoint = end;
        if (validW.kind === 'build' && validW.buildId) {
          const res = this.builder.damagePiece(validW.buildId, def.damage * def.pellets * mult * 0.34);
          this.fx.burst({ x: end.x, y: end.y, z: end.z }, { count: 5, colors: ['#e8c38d', '#c9975e', '#ffffff'], speed: [1.5, 4], size: [0.05, 0.12], life: [0.2, 0.45], gravity: -10, up: 1.0 });
          if (res?.destroyed) {
            this.audio.sfx('buildBreak', { vol: 0.55 });
            this.fx.burst({ x: end.x, y: end.y, z: end.z }, { count: 14, colors: ['#e8c38d', '#c9975e', '#9a6d3f', '#ffffff'], speed: [2, 5.5], size: [0.07, 0.17], life: [0.3, 0.65], gravity: -12, up: 2.0 });
          }
        } else {
          const colors = validW.kind === 'terrain' ? ['#c9b38c', '#a58c66', '#7f8f5a'] : validW.kind === 'harvest' ? ['#e8c38d', '#b98556', '#ffffff'] : ['#dfe8f2', '#9fb5ca', '#ffffff'];
          this.fx.burst({ x: end.x, y: end.y, z: end.z }, { count: 4, colors, speed: [1.4, 3.8], size: [0.05, 0.11], life: [0.18, 0.45], gravity: -11, up: 0.9 });
        }
      } else {
        end.copy(origin).addScaledVector(tmpDir, far);
      }
      this.fx.tracer(muzzle, hitPoint ?? end, def.tracerColor, def.id === 'sniper' ? 0.08 : 0.038, 0.07);
    }

    if (anyHit) {
      this.hud.hitMarker(anyHead, anyKill);
      this.audio.sfx(anyHead ? 'headshot' : 'hitmarker', { vol: 0.7 });
    }
    this.audio.sfx('shoot_' + def.sound, { vol: 0.8, rate: 0.96 + Math.random() * 0.08 });
    this.fx.burst({ x: muzzle.x, y: muzzle.y, z: muzzle.z }, {
      count: def.id === 'shotgun' ? 5 : 3, colors: ['#ffe38c', '#ffffff', '#ffb347'], speed: [3, 8], size: [0.06, 0.14], life: [0.05, 0.12], gravity: 0, up: 0.4,
    });
    const rec = def.recoil * (ads ? 0.62 : 1);
    p.pitch = clamp(p.pitch + rec * 0.55, -1.38, 1.38);
    p.yaw += (Math.random() - 0.5) * rec * 0.9;
    p.bloom = Math.min(def.spread * 2.5 + 0.035, p.bloom + def.bloom);
    this.gunKick = 1;
    this.lastShotAt = t;
    if (w.mag <= 0 && this.ammo[def.ammo] > 0) this.beginReload(true);
  }

  // ------------------------------------------------------------------ reload / heal / inventory

  private beginReload(auto: boolean): void {
    if (this.reloading || this.heal) return;
    const w = this.activeSlot >= 0 ? this.weapons[this.activeSlot] : null;
    if (!w) return;
    const def = WEAPONS[w.defId];
    if (w.mag >= def.mag) return;
    if (this.ammo[def.ammo] <= 0) {
      if (!auto) {
        this.audio.sfx('empty', { vol: 0.6 });
        this.hud.toast(`No ${AMMO_INFO[def.ammo].name}`, '#ffb3b3');
      }
      return;
    }
    this.reloading = true;
    this.reloadStart = this.time;
    this.reloadEnd = this.time + def.reload;
    this.audio.sfx('reload', { vol: 0.65 });
  }

  private manualReload(): void {
    if (this.state !== 'playing' || this.heal || this.buildMode) return;
    this.beginReload(false);
  }

  private cancelReload(): void {
    this.reloading = false;
  }

  private tryHeal(): void {
    if (this.state !== 'playing' || !this.player.alive || this.heal) return;
    const p = this.player;
    if (p.hp >= p.maxHp && p.shield >= 100) {
      this.hud.toast('Already at full health and shield', '#bfe9ff');
      return;
    }
    let kind: 'shield' | 'med' | null = null;
    if (p.hp < 60 && this.medkits > 0) kind = 'med';
    else if (p.shield < 100 && this.shieldCells > 0) kind = 'shield';
    else if (p.hp < p.maxHp && this.medkits > 0) kind = 'med';
    else {
      this.hud.toast('No healing items', '#ffb3b3');
      this.audio.sfx('empty', { vol: 0.5 });
      return;
    }
    // Healing cancels build mode so the ghost and placement cannot run during the heal.
    if (this.buildMode) this.setBuildMode(false);
    this.cancelReload();
    if (kind === 'shield') this.shieldCells--; else this.medkits--;
    const dur = kind === 'shield' ? 1.7 : 2.3;
    this.heal = { kind, start: this.time, end: this.time + dur };
    this.audio.sfx('healUse', { vol: 0.7 });
  }

  private selectSlot(slot: number): void {
    if (this.state !== 'playing' || !this.player.alive || this.heal) return;
    if (slot >= 0 && !this.weapons[slot]) return;
    if (slot === this.activeSlot) return;
    this.activeSlot = slot;
    this.cancelReload();
    this.nextFireAt = 0;
    this.gunKick = 0;
    this.adsT = 0;
    this.audio.sfx('equip', { vol: 0.55, rate: slot === -1 ? 0.85 : 1 + slot * 0.04 });
    this.refreshGunModel();
  }

  private refreshGunModel(): void {
    const w = this.activeSlot >= 0 ? this.weapons[this.activeSlot] : null;
    const key = w ? `${w.defId}:${w.rarity}` : '';
    if (key === this.gunKey) return;
    this.gunKey = key;
    if (this.gunModel) {
      this.gunHolder.remove(this.gunModel);
      this.gunModel = null;
    }
    if (!w) return;
    const def = WEAPONS[w.defId];
    const model: WeaponModel = createWeaponModel(this.pack, def.model, def.holdScale, rarityOf(w.rarity).color);
    // Held guns read better at a larger visual scale (loot pickups keep the base scale).
    model.group.scale.multiplyScalar(1.5);
    model.group.position.set(0.02, 0.02, 0.05);
    model.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.castShadow = true; });
    this.gunHolder.add(model.group);
    this.gunModel = model.group;
  }
  // ------------------------------------------------------------------ pickaxe, building, interaction

  private doPickaxeSwing(): void {
    const p = this.player;
    const t = this.time;
    this.nextSwingAt = t + 0.42;
    this.swingT0 = t;
    this.meleeUntil = t + 0.34;
    this.rig.play('attack-melee-right', { loop: false, clamp: true, force: true, fade: 0.04, timeScale: 2.0 });
    const dir = this.lookDir(new THREE.Vector3());
    const origin = this.camera.position.clone();
    const minT = Math.max(0.6, this.aimMinT);
    const far = 4.6 + minT;
    const bHit = this.bots.raycastBots(origin, dir, far);
    const validB = bHit && bHit.distance >= minT && bHit.distance - minT <= 3.6 ? bHit : null;
    const wRaw = this.world.raycastWorld(origin, dir, far, { harvest: true, terrain: true });
    const validW: WorldHit | null = wRaw && wRaw.distance >= minT && wRaw.distance - minT <= 4.0 ? wRaw : null;
    if (validB && (!validW || validB.distance < validW.distance)) {
      const bot = validB.bot;
      const point = origin.clone().addScaledVector(dir, validB.distance);
      const actual = this.bots.damageBot(bot, 22, 'player', { head: false, weaponName: 'Harvest Blade' });
      this.stats.damage += actual;
      this.hud.hitMarker(false, !bot.alive);
      this.audio.sfx('hitmarker', { vol: 0.6, rate: 0.85 });
      this.hud.damageNumber(point.clone().setY(point.y + 0.3), this.camera, actual, {});
      this.fx.burst({ x: point.x, y: point.y, z: point.z }, { count: 7, colors: ['#ffd23f', '#ffffff', '#5fe7ff'], speed: [2, 5], size: [0.05, 0.12], life: [0.2, 0.42], gravity: -9, up: 1.2 });
      return;
    }
    if (validW) {
      if (validW.kind === 'harvest' && validW.harvestId) {
        const h = this.world.harvestables.find((x) => x.id === validW.harvestId);
        if (h && h.active) { this.harvestHit(h, validW.point.clone()); return; }
      }
      if (validW.kind === 'build' && validW.buildId) {
        this.damageOwnBuild(validW.buildId, validW.point.clone());
        return;
      }
    }
    const near = this.world.findHarvestableNear(p.pos.x, p.pos.z, p.yaw, 3.3);
    if (near && Math.abs((near.y + 0.5) - (p.pos.y + 1.0)) < 3.4) {
      this.harvestHit(near, new THREE.Vector3(near.x, near.y + Math.min(1.4, near.height * 0.5), near.z));
      return;
    }
    const piece = this.builder.findPieceNear(p.pos.x + Math.sin(p.yaw) * 2.0, p.pos.z + Math.cos(p.yaw) * 2.0, p.pos.y, 2.6);
    if (piece) { this.damageOwnBuild(piece.id, new THREE.Vector3(piece.cx, piece.cy, piece.cz)); return; }
    this.audio.sfx('harvest', { vol: 0.14, rate: 1.25 });
  }

  private harvestHit(h: Harvestable, point: THREE.Vector3): void {
    const res = this.world.hitHarvestable(h, 36);
    this.mats[res.material] = Math.min(999, this.mats[res.material] + res.yielded);
    this.stats.materials += res.yielded;
    const info = MATERIAL_INFO[res.material];
    const c = HARVEST_COLORS[res.material];
    this.audio.sfx('harvest', { vol: 0.8, rate: 0.9 + Math.random() * 0.18 });
    this.fx.burst({ x: point.x, y: point.y, z: point.z }, { count: res.depleted ? 20 : 10, colors: c, speed: [1.8, 5.2], size: [0.06, 0.16], life: [0.25, 0.6], gravity: -11, up: 1.8 });
    this.hud.floatText(new THREE.Vector3(point.x, point.y + 0.45, point.z), this.camera, `+${res.yielded} ${info.name}`, 'gain-mat', info.color, 18);
    if (res.depleted) {
      this.audio.sfx('buildBreak', { vol: 0.6 });
      this.fx.burst({ x: h.x, y: h.y + 0.8, z: h.z }, { count: 16, colors: c, speed: [2, 6], size: [0.08, 0.2], life: [0.35, 0.75], gravity: -12, up: 2.4 });
      this.hud.toast(`${res.label} fully harvested`, info.color, res.material);
    }
  }

  private damageOwnBuild(id: string, point: THREE.Vector3): void {
    const res = this.builder.damagePiece(id, 70);
    this.audio.sfx('harvest', { vol: 0.6, rate: 0.8 });
    this.fx.burst({ x: point.x, y: point.y, z: point.z }, { count: res?.destroyed ? 16 : 7, colors: ['#e8c38d', '#c9975e', '#ffffff'], speed: [2, 5], size: [0.06, 0.15], life: [0.25, 0.55], gravity: -11, up: 1.6 });
    if (res?.destroyed) this.audio.sfx('buildBreak', { vol: 0.6 });
  }

  private setBuildMode(on: boolean): void {
    if (this.state !== 'playing' || !this.player.alive || this.heal) return;
    if (on === this.buildMode) return;
    if (on) {
      this.cancelReload();
      this.buildMode = true;
      this.builder.setMaterial(this.buildMaterial);
      this.audio.sfx('equip', { vol: 0.5, rate: 0.9 });
      this.hud.showPrompt(null);
    } else {
      this.buildMode = false;
      this.builder.hideGhost();
    }
  }

  private updateBuildMode(dt: number): void {
    void dt;
    const p = this.player;
    const t = this.time;
    const spec: BuildSpec = this.builder.computeSpec(p.pos.x, p.pos.z, p.yaw, p.pos.y, this.buildType);
    const chk = this.builder.validate(spec, p.pos.x, p.pos.z, p.pos.y, false);
    const poor = this.mats[this.buildMaterial] < BUILD_COST;
    const colorState: 'valid' | 'blocked' | 'poor' = chk.ok && p.grounded ? (poor ? 'poor' : 'valid') : 'blocked';
    this.builder.updateGhost(spec, colorState);
    if ((this.mouse.left || this.lmbEdge) && t >= this.nextPlaceAt) {
      if (!p.grounded) {
        this.nextPlaceAt = t + 0.3;
        this.lmbEdge = false;
      } else if (chk.ok && !poor) {
        this.nextPlaceAt = t + 0.13;
        const piece = this.builder.place(spec, this.buildMaterial);
        if (piece) {
          this.mats[this.buildMaterial] -= BUILD_COST;
          this.lastPlaceAt = t;
          this.gunKick = 0.8;
          const info = MATERIAL_INFO[this.buildMaterial];
          this.audio.sfx(info.buildSound, { vol: 0.75, rate: 0.94 + Math.random() * 0.12 });
          this.fx.burst({ x: piece.cx, y: piece.cy, z: piece.cz }, { count: 8, colors: HARVEST_COLORS[this.buildMaterial], speed: [1.5, 3.6], size: [0.06, 0.14], life: [0.22, 0.5], gravity: -10, up: 1.2 });
          this.lmbEdge = false;
        }
      } else {
        this.nextPlaceAt = t + 0.25;
        // Only give feedback once per click, not every retry while the button is held.
        if (this.lmbEdge) {
          if (poor) this.hud.toast(`Need ${BUILD_COST} ${MATERIAL_INFO[this.buildMaterial].name.toLowerCase()}`, '#ffb347');
          this.audio.sfx('empty', { vol: 0.5 });
        }
        this.lmbEdge = false;
      }
    }
  }

  private doInteract(): void {
    if (this.state !== 'playing' || !this.player.alive || this.buildMode || this.heal) return;
    const info = this.loot.getInteractInfo();
    if (!info) return;
    if (info.kind === 'chest') {
      const c: Chest = info.chest;
      if (this.loot.openChest(c, true)) {
        this.stats.chests++;
        this.audio.sfx('chest', { vol: 0.85 });
        this.fx.burst({ x: c.x, y: c.y + 0.9, z: c.z }, { count: 16, colors: ['#ffe38c', '#ffc247', '#ffffff'], speed: [1.4, 3.8], size: [0.06, 0.14], life: [0.4, 0.8], gravity: -6, up: 2.6 });
        this.hud.toast('Chest opened', '#ffe38c', 'chest');
      }
    } else {
      this.pickupWeapon(info.pickup, info.weapon);
    }
  }

  private pickupWeapon(pickup: Pickup, w: WeaponInstance): void {
    const p = this.player;
    let slot = this.weapons.findIndex((x) => !x);
    if (slot < 0) {
      slot = this.activeSlot >= 0 ? this.activeSlot : 0;
      const old = this.weapons[slot];
      if (old) {
        const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
        this.loot.dropItem({ kind: 'weapon', weapon: { defId: old.defId, rarity: old.rarity, mag: old.mag } }, p.pos.x, p.pos.y, p.pos.z, { vx: fx * 2.2, vz: fz * 2.2, vy: 4.6 });
      }
    }
    this.loot.removePickup(pickup);
    this.weapons[slot] = { defId: w.defId, rarity: w.rarity, mag: w.mag };
    this.activeSlot = slot;
    this.cancelReload();
    this.nextFireAt = 0;
    this.gunKick = 0;
    this.adsT = 0;
    this.refreshGunModel();
    this.audio.sfx('pickup', { vol: 0.8, rate: 1.05 });
    const rar = rarityOf(w.rarity);
    this.hud.toast(`${rar.name} ${WEAPONS[w.defId].name}`, rar.color, w.defId);
  }

  /** Auto-pickup of ammo, heals and materials. Returns true when the item was consumed. */
  collectAuto(item: LootItem): boolean {
    if (this.state !== 'playing' || !this.player.alive) return false;
    const head = this.tmp3.set(this.player.pos.x, this.player.pos.y + 2.0, this.player.pos.z);
    if (item.kind === 'ammo') {
      const info = AMMO_INFO[item.ammo];
      const cur = this.ammo[item.ammo];
      const add = Math.min(item.amount, info.cap - cur);
      if (add <= 0) return false;
      this.ammo[item.ammo] = cur + add;
      this.audio.sfx('ammo', { vol: 0.55 });
      this.hud.floatText(head, this.camera, `+${add} ${info.name}`, 'gain-ammo', info.color, 16);
      return true;
    }
    if (item.kind === 'heal') {
      const isShield = item.item === 'shieldCell';
      const cap = isShield ? 9 : 6;
      const cur = isShield ? this.shieldCells : this.medkits;
      if (cur >= cap) return false;
      if (isShield) this.shieldCells = Math.min(cap, cur + item.amount);
      else this.medkits = Math.min(cap, cur + item.amount);
      this.audio.sfx('pickup', { vol: 0.5, rate: 1.25 });
      this.hud.floatText(head, this.camera, isShield ? '+Shield Cell' : '+Medkit', 'gain-heal', isShield ? '#7fe9ff' : '#8df08d', 16);
      return true;
    }
    if (item.kind !== 'mats') return false;
    const matInfo = MATERIAL_INFO[item.material];
    if (this.mats[item.material] >= 999) return false;
    const add = Math.min(item.amount, 999 - this.mats[item.material]);
    this.mats[item.material] += add;
    this.stats.materials += add;
    this.audio.sfx('pickup', { vol: 0.42, rate: 0.9 });
    this.hud.floatText(head, this.camera, `+${add} ${matInfo.name}`, 'gain-mat', matInfo.color, 16);
    return true;
  }

  /** Bots place a quick wooden wall toward a threat. */
  botBuildWall(bot: Bot, tx: number, tz: number): boolean {
    if (this.builder.pieces.size >= 90) return false;
    const yaw = Math.atan2(tx - bot.pos.x, tz - bot.pos.z);
    const spec = this.builder.computeSpec(bot.pos.x, bot.pos.z, yaw, bot.pos.y, 'wall');
    const chk = this.builder.validate(spec, bot.pos.x, bot.pos.z, bot.pos.y, true);
    if (!chk.ok) return false;
    const piece = this.builder.place(spec, 'wood');
    if (!piece) return false;
    this.fx.burst({ x: piece.cx, y: piece.cy, z: piece.cz }, { count: 6, colors: HARVEST_COLORS.wood, speed: [1.5, 3.5], size: [0.06, 0.14], life: [0.25, 0.5], gravity: -10, up: 1.2 });
    const d = Math.hypot(bot.pos.x - this.player.pos.x, bot.pos.z - this.player.pos.z);
    if (d < 52) this.audio.sfx('buildWood', { vol: clamp(1 - d / 52, 0, 0.6) * 0.7, rate: 0.95 });
    return true;
  }
  // ------------------------------------------------------------------ storm, damage, match end

  private onStormTick(dps: number): void {
    if (this.state === 'ended') return;
    for (const b of this.bots.bots) this.bots.damageBotByStorm(b, dps);
    if (this.state === 'playing' && this.storm.isOutside(this.player.pos.x, this.player.pos.z)) {
      this.applyStormDamage(dps);
    }
  }

  applyStormDamage(dps: number): void {
    const p = this.player;
    if (!p.alive || this.state !== 'playing') return;
    p.hp -= dps;
    this.lastHurtAt = this.time;
    this.audio.sfx('stormHit', { vol: 0.55 });
    this.hud.floatText(this.tmp3.set(p.pos.x, p.pos.y + 2.0, p.pos.z), this.camera, `-${dps} STORM`, 'dmg-storm', '#c79bff', 17);
    if (p.hp <= 0) {
      p.hp = 0;
      this.die('The Storm');
    }
  }

  damagePlayer(amount: number, source: { name: string; x: number; z: number }, meta: { head?: boolean; weaponName?: string } = {}): void {
    const p = this.player;
    if (!p.alive || this.state !== 'playing' || this.endAt !== null) return;
    let remaining = amount;
    let shieldBroke = false;
    if (p.shield > 0) {
      const a = Math.min(p.shield, remaining);
      p.shield -= a;
      remaining -= a;
      if (p.shield <= 0) shieldBroke = true;
    }
    p.hp -= remaining;
    this.lastHurtAt = this.time;
    const srcYaw = Math.atan2(source.x - p.pos.x, source.z - p.pos.z);
    const rel = Math.atan2(Math.sin(srcYaw - p.yaw), Math.cos(srcYaw - p.yaw));
    this.hud.damageIndicator(rel);
    this.hud.hurtFlash();
    this.hud.spawnFloatAt(
      window.innerWidth / 2 + (Math.random() - 0.5) * 60,
      window.innerHeight / 2 + 72 + (Math.random() - 0.5) * 20,
      `-${Math.max(1, Math.round(amount))}`, 'dmg-taken', meta.head ? '#ffd23f' : '#ff6b6b', meta.head ? 22 : 18,
    );
    this.audio.sfx('hurt', { vol: 0.7 });
    if (shieldBroke) {
      this.audio.sfx('hitmarker', { vol: 0.5, rate: 0.7 });
      this.hud.toast('Shield broken!', '#8be9ff');
      this.fx.burst({ x: p.pos.x, y: p.pos.y + 1.2, z: p.pos.z }, { count: 10, colors: ['#7fe9ff', '#ffffff'], speed: [1.5, 4], size: [0.05, 0.12], life: [0.2, 0.45], gravity: -4, up: 1.0 });
    }
    if (p.hp <= 0) {
      p.hp = 0;
      this.die(source.name);
    }
  }

  private die(killerName: string): void {
    const p = this.player;
    if (!p.alive) return;
    p.alive = false;
    p.hp = 0;
    this.state = 'ended';
    this.endWon = false;
    this.endAt = this.time + 1.25;
    this.killerName = killerName;
    this.buildMode = false;
    this.builder.hideGhost();
    this.mapOpen = false;
    this.hud.setMapOverlay(false);
    this.heal = null;
    this.reloading = false;
    this.mouse.left = false;
    this.mouse.right = false;
    this.lmbEdge = false;
    this.keys.clear();
    this.clearTouchState();
    this.rig.play('die', { loop: false, clamp: true, force: true, fade: 0.08 });
    this.audio.sfx('defeat', { vol: 0.9 });
    this.audio.setWind(0);
    this.audio.setStorm(0);
    this.hud.setScope(false);
    this.hud.showBanner('ELIMINATED', killerName ? `Taken down by ${killerName}` : 'Lost to the storm', 'danger', 2.2);
    this.releasePointer();
  }

  private win(): void {
    if (this.state === 'ended' || !this.player.alive) return;
    this.state = 'ended';
    this.endWon = true;
    this.endAt = this.time + 2.4;
    this.killerName = '';
    this.buildMode = false;
    this.builder.hideGhost();
    this.mapOpen = false;
    this.hud.setMapOverlay(false);
    this.heal = null;
    this.reloading = false;
    this.mouse.left = false;
    this.mouse.right = false;
    this.lmbEdge = false;
    this.keys.clear();
    this.clearTouchState();
    this.audio.sfx('victory', { vol: 0.95 });
    this.audio.setWind(0);
    this.audio.setStorm(0);
    this.hud.setScope(false);
    this.hud.showBanner('STORM CHAMPION!', 'Last one standing on the island', 'gold', 2.4);
    this.hud.toast('You won the match!', '#ffd23f', 'stormEye');
    this.releasePointer();
  }

  onBotKilled(remaining: number, byPlayer: boolean): void {
    void byPlayer;
    if (remaining <= 0 && this.player.alive && this.state !== 'ended') this.win();
  }

  private updateEnd(t: number): void {
    if (this.endAt === null || this.state !== 'ended' || this.endDone) return;
    if (t < this.endAt) return;
    this.endDone = true;
    this.endAt = null;
    const remaining = this.bots.aliveCount();
    const placement = this.endWon ? 1 : Math.min(TOTAL_COMBATANTS, remaining + 1);
    this.hud.setHudVisible(false);
    this.hud.clearNameplates();
    this.hud.showEndScreen({
      won: this.endWon, placement, total: TOTAL_COMBATANTS,
      eliminations: this.stats.eliminations, damage: this.stats.damage, chests: this.stats.chests,
      materials: this.stats.materials, time: this.matchTime, killerName: this.killerName,
    });
    this.audio.setMusicMode('menu');
    this.audio.setWind(0);
    this.audio.setStorm(0);
    this.opts.onEnd?.(this.endWon);
  }
  // ------------------------------------------------------------------ HUD sync

  private updateHud(): void {
    const p = this.player;
    const hud = this.hud;
    const t = this.time;
    const playing = this.state === 'playing';
    const ended = this.state === 'ended';
    const storm = this.storm;

    // aim crosshair check
    let enemy = false;
    if (playing && p.alive && !this.buildMode && !this.heal && this.activeSlot >= 0) {
      const dir = this.lookDir(new THREE.Vector3());
      const origin = this.camera.position;
      const minT = Math.max(0.6, this.aimMinT);
      const far = 140 + minT;
      const bHit = this.bots.raycastBots(origin, dir, far);
      const wRaw = this.world.raycastWorld(origin, dir, far, { harvest: false, terrain: true });
      const wOk = wRaw && wRaw.distance >= minT ? wRaw : null;
      enemy = !!bHit && bHit.distance >= minT && (!wOk || bHit.distance < wOk.distance);
      const w = this.weapons[this.activeSlot];
      const def = w ? WEAPONS[w.defId] : null;
      const ads = this.mouse.right && !!def;
      this.currentSpreadNow = def ? this.currentSpread(def, ads) : 0;
    } else {
      this.currentSpreadNow = 0;
    }
    const scope = this.isScoped();
    hud.setScope(scope);
    const showCh = playing && p.alive && !scope && !this.heal;
    const gap = this.buildMode || this.activeSlot === -1 ? 3 : 5 + Math.min(44, this.currentSpreadNow * 760);
    hud.updateCrosshair(gap, enemy && !this.buildMode && this.activeSlot >= 0, showCh);

    // vitals, hotbar, materials, counts
    hud.updateVitals(p.hp, p.maxHp, p.shield, this.shieldCells, this.medkits, !!this.heal);
    const weapons = this.weapons.map((w) => (w ? { defId: w.defId, rarity: w.rarity, mag: w.mag, reserve: this.ammo[WEAPONS[w.defId].ammo] } : null));
    hud.renderHotbar({
      weapons, activeSlot: this.activeSlot, buildMode: this.buildMode, buildType: this.buildType,
      buildMaterial: this.buildMaterial, shieldCells: this.shieldCells, medkits: this.medkits, healing: !!this.heal,
    });
    hud.updateMaterials(this.mats, this.buildMaterial, this.buildMode);
    hud.setCounts(this.bots.aliveCount() + (p.alive ? 1 : 0), this.stats.eliminations);
    hud.updateStorm(storm.getStatus());
    hud.updateCompass(p.yaw);

    // progress bar
    if (playing && p.alive) {
      if (this.reloading) {
        const pr = clamp((t - this.reloadStart) / Math.max(0.01, this.reloadEnd - this.reloadStart), 0, 1);
        hud.showUseProgress(pr, 'RELOADING');
      } else if (this.heal) {
        const pr = clamp((t - this.heal.start) / Math.max(0.01, this.heal.end - this.heal.start), 0, 1);
        hud.showUseProgress(pr, this.heal.kind === 'shield' ? 'USING SHIELD CELL' : 'USING MEDKIT');
      } else {
        hud.showUseProgress(null);
      }
    } else {
      hud.showUseProgress(null);
    }

    // interaction prompt
    if (playing && p.alive && !this.buildMode && !this.heal && !this.reloading) {
      const info = this.loot.getInteractInfo();
      if (info) {
        const useKey = this.touchInputEnabled ? 'USE' : 'E';
        if (info.kind === 'chest') {
          hud.showPrompt(`${icon('chest')} <kbd>${useKey}</kbd> <span>Open Chest</span>`);
        } else {
          const def = WEAPONS[info.weapon.defId];
          const rar = rarityOf(info.weapon.rarity);
          const cur = this.activeSlot >= 0 ? this.weapons[this.activeSlot] : this.weapons[0];
          let note = '';
          if (this.weapons.every((s) => !!s) && cur) note = `<em>swap for ${WEAPONS[cur.defId].name}</em>`;
          hud.showPrompt(`${icon(def.id)} <kbd>${useKey}</kbd> <span>Pick up <b style="color:${rar.color}">${rar.name} ${def.name}</b></span> <em>${info.weapon.mag} / ${this.ammo[def.ammo]}</em>${note}`);
        }
      } else {
        hud.showPrompt(null);
      }
    } else if (this.buildMode && playing) {
      const poor = this.mats[this.buildMaterial] < BUILD_COST;
      const label = poor
        ? `Need ${BUILD_COST} ${MATERIAL_INFO[this.buildMaterial].name.toLowerCase()}`
        : this.touchInputEnabled ? 'Tap FIRE to place · MAT switches material · BUILD exits' : 'Click to place · T switch material · Q exit build';
      hud.showPrompt(`<span class="prompt-build">${label}</span>`);
    } else {
      hud.showPrompt(null);
    }

    // drop instructions and altimeter
    if (this.state === 'bus') {
      hud.showDropHint(true, 'DROP FROM THE DROP LINER', this.touchInputEnabled
        ? 'Tap <kbd>JUMP</kbd> to leave the Drop Liner · steer with the joystick'
        : 'Press <kbd>SPACE</kbd> or <kbd>E</kbd> to jump · then steer toward loot');
    } else if (this.state === 'skydive') {
      hud.showDropHint(true, 'SKYDIVING', this.touchInputEnabled
        ? 'Steer with the joystick · tap <kbd>JUMP</kbd> to open your glider'
        : 'Steer with <kbd>WASD</kbd> · press <kbd>SPACE</kbd> to open your glider');
    } else if (this.state === 'glide') {
      hud.showDropHint(true, 'GLIDING', this.touchInputEnabled
        ? 'Steer with the joystick · hold <kbd>JUMP</kbd> to descend faster'
        : 'Steer with <kbd>WASD</kbd> · hold <kbd>SPACE</kbd> to descend faster');
    } else {
      hud.showDropHint(false);
    }
    const inAir = this.state === 'skydive' || this.state === 'glide';
    if (inAir) {
      const ground = this.world.supportHeight(p.pos.x, p.pos.z, p.pos.y + 0.3);
      hud.updateAltimeter(true, p.pos.y - ground, this.state === 'skydive' ? 'SKYDIVE' : 'GLIDE');
    } else {
      hud.updateAltimeter(false, 0, '');
    }
    hud.setSpeedLines(this.state === 'skydive' || (this.state === 'glide' && this.keys.has('Space')));

    // storm overlay, warnings and ambience
    const outside = playing && storm.isOutside(p.pos.x, p.pos.z);
    hud.setStormOverlay(outside);
    if (outside && t - this.lastStormToast > 6) {
      this.lastStormToast = t;
      hud.toast('You are outside the safe zone!', '#d0b3ff', 'storm');
      this.audio.sfx('stormWarn', { vol: 0.5, rate: 1.2 });
    }
    const cx = p.pos.x - storm.currentCenter.x, cz = p.pos.z - storm.currentCenter.y;
    const edgeDist = Math.abs(Math.hypot(cx, cz) - storm.currentRadius);
    this.outerNear = clamp(1 - edgeDist / 24, 0, 1);
    const wind = this.state === 'skydive' ? 0.95 : this.state === 'glide' ? 0.5 : playing ? clamp(p.speedXZ / PLAYER_SPRINT, 0, 1) * 0.24 : 0.12;
    this.audio.setWind(wind);
    this.audio.setStorm(outside ? 0.85 : this.outerNear * 0.22);

    // capture hint
    const locked = document.pointerLockElement === this.canvas;
    hud.setCaptureHint(!this.touchInputEnabled && !locked && !this.fallbackAim && !ended);

    // nameplates and minimap
    hud.updateNameplates(this.bots.bots, this.camera, p.pos, playing && !ended, t);
    if (!ended) {
      hud.drawMinimap(this.world.mapCanvas, {
        storm, playerPos: p.pos, playerYaw: p.yaw, showPlayer: this.state !== 'bus',
        busT: this.busT, busStart: this.busStart, busEnd: this.busEnd, busPos: this.busPos, inAir: this.state !== 'playing',
      });
    }
  }

  // ------------------------------------------------------------------ dropship & cleanup

  private createDropship(): THREE.Group {
    const g = new THREE.Group();
    const hull = new THREE.MeshStandardMaterial({ color: 0x243d69, roughness: 0.5, metalness: 0.35 });
    const light = new THREE.MeshStandardMaterial({ color: 0xe8eef7, roughness: 0.5, metalness: 0.2 });
    const accent = new THREE.MeshStandardMaterial({ color: 0xffb52e, roughness: 0.4, metalness: 0.3, emissive: 0x3a2100, emissiveIntensity: 0.45 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x131d32, roughness: 0.7 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x7fe6ff, roughness: 0.15, metalness: 0.4, emissive: 0x1b8bb5, emissiveIntensity: 1.1 });
    const glow = new THREE.MeshBasicMaterial({ color: 0x6ff3ff, toneMapped: false });
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): THREE.Mesh => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, rz);
      m.castShadow = true;
      g.add(m);
      return m;
    };
    // fuselage
    add(new THREE.BoxGeometry(3.0, 2.4, 10.0), hull, 0, 0, 0);
    add(new THREE.BoxGeometry(2.5, 0.8, 8.6), light, 0, -1.38, -0.2);
    add(new THREE.BoxGeometry(3.08, 0.42, 9.6), accent, 0, 0.22, 0);
    add(new THREE.BoxGeometry(2.3, 1.6, 1.8), hull, 0, -0.12, 5.7);
    add(new THREE.BoxGeometry(2.36, 0.55, 1.0), glass, 0, 0.5, 5.25);
    add(new THREE.BoxGeometry(1.3, 0.9, 0.9), accent, 0, -0.2, 6.85);
    // wings
    add(new THREE.BoxGeometry(13.6, 0.34, 3.0), hull, 0, 0.36, -1.3);
    add(new THREE.BoxGeometry(13.8, 0.38, 0.62), accent, 0, 0.37, -0.15);
    add(new THREE.BoxGeometry(1.1, 0.52, 1.9), accent, -6.55, 0.42, -1.4);
    add(new THREE.BoxGeometry(1.1, 0.52, 1.9), accent, 6.55, 0.42, -1.4);
    // engine pods + thrusters
    for (const sx of [-3.4, 3.4]) {
      add(new THREE.BoxGeometry(1.5, 1.15, 3.0), light, sx, -0.72, -1.1);
      add(new THREE.BoxGeometry(1.56, 0.3, 3.05), accent, sx, -0.2, -1.1);
      add(new THREE.CylinderGeometry(0.5, 0.56, 0.4, 12), glow, sx, -0.72, -2.72, Math.PI / 2, 0, 0);
      add(new THREE.CylinderGeometry(0.42, 0.5, 0.3, 12), dark, sx, -0.72, 0.45, Math.PI / 2, 0, 0);
    }
    // tail
    add(new THREE.BoxGeometry(0.3, 2.7, 2.2), hull, 0, 2.0, -4.55);
    add(new THREE.BoxGeometry(0.36, 0.72, 1.5), accent, 0, 3.15, -4.85);
    add(new THREE.BoxGeometry(5.0, 0.24, 1.4), hull, 0, 0.95, -4.95);
    add(new THREE.BoxGeometry(0.5, 0.34, 1.42), accent, -2.35, 0.95, -4.95);
    add(new THREE.BoxGeometry(0.5, 0.34, 1.42), accent, 2.35, 0.95, -4.95);
    // hovering vanes at the wing tips
    for (const sx of [-5.6, 5.6]) {
      const vane = add(new THREE.BoxGeometry(0.2, 2.1, 1.5), accent, sx, 1.45, -2.4);
      this.shipFins.push(vane);
      add(new THREE.BoxGeometry(0.9, 0.3, 1.2), dark, sx, 0.52, -2.4);
      add(new THREE.CylinderGeometry(0.22, 0.22, 0.9, 8), glow, sx, 0.1, -2.4, 0, 0, Math.PI / 2);
    }
    // rear ramp + belly lights
    add(new THREE.BoxGeometry(2.2, 0.18, 2.0), dark, 0, -1.7, -5.4, 0.62, 0, 0);
    for (const sz of [-3.6, -1.2, 1.2]) add(new THREE.BoxGeometry(1.8, 0.08, 0.4), glow, 0, -1.82, sz);
    g.scale.setScalar(1.22);
    return g;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    window.clearTimeout(this.lockTimer);
    this.clearTouchState();
    this.unbindInput();
    this.releasePointer();
    this.builder.dispose();
    this.bots.dispose();
    this.loot.dispose();
    this.storm.dispose();
    this.rig.dispose();
    this.gunHolder.removeFromParent();
    this.pickHolder.removeFromParent();
    this.glider.removeFromParent();
    this.scene.remove(this.dropship);
    this.dropship.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
    });
    this.fx.dispose();
    this.camera.removeFromParent();
    this.audio.setWind(0);
    this.audio.setStorm(0);
    this.audio.setMusicMode('off');
    this.hud.setScope(false);
    this.hud.setHudVisible(false);
    this.hud.setPaused(false, true);
  }
}
