import './touch.css';
import type { Game } from './game';

/** True on phones/tablets and in touch emulation. Override with ?touch=1 or ?touch=0. */
export function isTouchDevice(): boolean {
  try {
    const q = new URLSearchParams(window.location.search).get('touch');
    if (q === '1') return true;
    if (q === '0') return false;
  } catch {
    // ignore
  }
  const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  return coarse || (navigator.maxTouchPoints ?? 0) > 0 || 'ontouchstart' in window;
}

type PressName = 'interact' | 'build' | 'heal' | 'reload' | 'swap' | 'map' | 'pause' | 'material';

interface BtnDef {
  act: string;
  label: string;
  cls: string;
  aria: string;
}

const BUTTONS: BtnDef[] = [
  { act: 'fire', label: 'FIRE', cls: 't-fire', aria: 'Fire' },
  { act: 'aim', label: 'AIM', cls: 't-aim', aria: 'Aim down sights' },
  { act: 'jump', label: 'JUMP', cls: 't-jump', aria: 'Jump, drop or open glider' },
  { act: 'reload', label: 'RELOAD', cls: 't-reload', aria: 'Reload' },
  { act: 'interact', label: 'USE', cls: 't-use', aria: 'Use or pick up' },
  { act: 'swap', label: 'SWAP', cls: 't-swap', aria: 'Swap weapon' },
  { act: 'build', label: 'BUILD', cls: 't-build', aria: 'Build mode' },
  { act: 'heal', label: 'HEAL', cls: 't-heal', aria: 'Heal' },
  { act: 'material', label: 'MAT', cls: 't-mat', aria: 'Switch build material' },
  { act: 'map', label: 'MAP', cls: 't-map', aria: 'Open map' },
  { act: 'pause', label: 'MENU', cls: 't-pause', aria: 'Pause' },
];

/**
 * On-screen controls for touch screens (Android APK WebView and mobile browsers).
 * Desktop input is untouched: when `enabled` is false nothing is created or bound.
 */
export class TouchControls {
  readonly enabled: boolean;
  private game: Game | null = null;
  private root: HTMLDivElement | null = null;
  private lookEl: HTMLDivElement | null = null;
  private joyBase: HTMLDivElement | null = null;
  private joyKnob: HTMLDivElement | null = null;
  private btns = new Map<string, HTMLButtonElement>();
  private hotbarEl: HTMLElement | null = null;
  private mapEl: HTMLElement | null = null;
  private visible = false;

  private joyPointer: number | null = null;
  private lookPointer: number | null = null;
  private lookLastX = 0;
  private lookLastY = 0;
  private firePointer: number | null = null;
  private jumpPointer: number | null = null;
  private aimOn = false;

  constructor() {
    this.enabled = isTouchDevice();
    if (!this.enabled) return;
    this.buildDom();
    this.hotbarEl = document.getElementById('hotbar');
    this.mapEl = document.getElementById('map-overlay');
    this.hotbarEl?.addEventListener('pointerdown', this.onHotbarDown);
    this.mapEl?.addEventListener('pointerdown', this.onMapDown);
    window.addEventListener('blur', this.onWindowBlur);
  }

  // ------------------------------------------------------------------ lifecycle

  /** Attach to a running match. No-op on non-touch devices. */
  bind(game: Game): void {
    this.unbind();
    if (!this.enabled || !this.root) return;
    this.game = game;
    game.setTouchInputEnabled(true);
    this.root.classList.remove('hidden');
    document.documentElement.classList.add('touch-mode');
    this.visible = true;
    this.sync();
  }

  /** Detach from the current match and release every held input. */
  unbind(): void {
    if (this.game) {
      this.releaseAll();
      this.game.setTouchInputEnabled(false);
      this.game = null;
    }
    this.root?.classList.add('hidden');
    document.documentElement.classList.remove('touch-mode');
    this.visible = false;
  }

  /** Called every frame from the main loop: hides the layer while paused, on the map or after the match ends. */
  update(): void {
    const g = this.game;
    if (!g || !this.enabled || !this.root) return;
    const mapOpen = !!this.mapEl && !this.mapEl.classList.contains('hidden');
    const show = !g.paused && g.state !== 'ended' && !mapOpen;
    if (show !== this.visible) {
      this.visible = show;
      this.root.classList.toggle('hidden', !show);
      if (!show) this.releaseAll();
    }
    if (show) this.sync();
  }

  private releaseAll(): void {
    this.joyPointer = null;
    this.lookPointer = null;
    this.firePointer = null;
    this.jumpPointer = null;
    this.aimOn = false;
    this.resetJoyVisual();
    this.joyBase?.classList.remove('active');
    this.lookEl?.classList.remove('active');
    if (this.game) {
      this.game.setTouchMove(0, 0);
      this.game.setTouchButton('fire', false);
      this.game.setTouchButton('jump', false);
      this.game.setTouchButton('aim', false);
    }
    this.root?.querySelectorAll('.t-btn.down, .t-btn.on').forEach((b) => b.classList.remove('down', 'on'));
  }

  private sync(): void {
    const g = this.game;
    if (!g || !this.root) return;
    this.root.classList.toggle('build-on', g.buildMode);
    this.btns.get('build')?.classList.toggle('on', g.buildMode);
    const jump = this.btns.get('jump');
    if (jump) {
      const label = g.state === 'bus' ? 'DROP' : g.state === 'skydive' ? 'GLIDE' : 'JUMP';
      if (jump.textContent !== label) jump.textContent = label;
    }
    const prompt = document.getElementById('interact-prompt');
    this.btns.get('interact')?.classList.toggle('ready', !!prompt && !prompt.classList.contains('hidden'));
  }

  // ------------------------------------------------------------------ DOM

  private buildDom(): void {
    const app = document.getElementById('app') ?? document.body;
    const root = document.createElement('div');
    root.id = 'touch-ui';
    root.className = 'hidden';
    root.setAttribute('aria-hidden', 'true');

    const look = document.createElement('div');
    look.id = 'touch-look';
    root.appendChild(look);

    const joy = document.createElement('div');
    joy.id = 'touch-joy';
    joy.className = 't-joy';
    joy.innerHTML = '<div class="t-joy-ring"></div><div class="t-joy-knob"></div>';
    root.appendChild(joy);

    for (const def of BUTTONS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `t-btn ${def.cls}`;
      b.dataset.act = def.act;
      b.textContent = def.label;
      b.setAttribute('aria-label', def.aria);
      b.tabIndex = -1;
      root.appendChild(b);
      this.btns.set(def.act, b);
    }

    app.appendChild(root);
    this.root = root;
    this.lookEl = look;
    this.joyBase = joy;
    this.joyKnob = joy.querySelector<HTMLDivElement>('.t-joy-knob');

    root.addEventListener('pointerdown', this.onRootDown);
    root.addEventListener('pointerup', this.onRootUp);
    root.addEventListener('pointercancel', this.onRootUp);
    root.addEventListener('contextmenu', (e) => e.preventDefault());
    joy.addEventListener('pointerdown', this.onJoyDown);
    joy.addEventListener('pointermove', this.onJoyMove);
    joy.addEventListener('pointerup', this.onJoyUp);
    joy.addEventListener('pointercancel', this.onJoyUp);
    look.addEventListener('pointerdown', this.onLookDown);
    look.addEventListener('pointermove', this.onLookMove);
    look.addEventListener('pointerup', this.onLookUp);
    look.addEventListener('pointercancel', this.onLookUp);
  }

  // ------------------------------------------------------------------ joystick

  private onJoyDown = (e: PointerEvent): void => {
    if (this.joyPointer !== null || !this.game) return;
    e.preventDefault();
    e.stopPropagation();
    this.joyPointer = e.pointerId;
    try { this.joyBase?.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    this.joyBase?.classList.add('active');
    this.updateJoy(e);
  };

  private onJoyMove = (e: PointerEvent): void => {
    if (e.pointerId !== this.joyPointer) return;
    e.preventDefault();
    this.updateJoy(e);
  };

  private onJoyUp = (e: PointerEvent): void => {
    if (e.pointerId !== this.joyPointer) return;
    this.joyPointer = null;
    this.joyBase?.classList.remove('active');
    this.resetJoyVisual();
    this.game?.setTouchMove(0, 0);
  };

  private updateJoy(e: PointerEvent): void {
    const base = this.joyBase;
    if (!base || !this.game) return;
    const r = base.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const maxR = r.width * 0.36;
    let dx = e.clientX - cx;
    let dy = e.clientY - cy;
    const len = Math.hypot(dx, dy);
    if (len > maxR) {
      dx = (dx / len) * maxR;
      dy = (dy / len) * maxR;
    }
    if (this.joyKnob) this.joyKnob.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
    let nx = dx / maxR;
    let ny = -dy / maxR;
    const mag = Math.hypot(nx, ny);
    if (mag < 0.14) {
      nx = 0;
      ny = 0;
    }
    this.game.setTouchMove(nx, ny);
  }

  private resetJoyVisual(): void {
    if (this.joyKnob) this.joyKnob.style.transform = 'translate(0px, 0px)';
  }

  // ------------------------------------------------------------------ look drag

  private onLookDown = (e: PointerEvent): void => {
    if (this.lookPointer !== null || !this.game) return;
    e.preventDefault();
    this.lookPointer = e.pointerId;
    this.lookLastX = e.clientX;
    this.lookLastY = e.clientY;
    try { this.lookEl?.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    this.lookEl?.classList.add('active');
  };

  private onLookMove = (e: PointerEvent): void => {
    if (e.pointerId !== this.lookPointer) return;
    e.preventDefault();
    const dx = e.clientX - this.lookLastX;
    const dy = e.clientY - this.lookLastY;
    this.lookLastX = e.clientX;
    this.lookLastY = e.clientY;
    this.game?.addTouchLook(dx, dy);
  };

  private onLookUp = (e: PointerEvent): void => {
    if (e.pointerId !== this.lookPointer) return;
    this.lookPointer = null;
    this.lookEl?.classList.remove('active');
  };

  // ------------------------------------------------------------------ buttons

  private onRootDown = (e: PointerEvent): void => {
    const g = this.game;
    if (!g) return;
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('.t-btn');
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    const act = btn.dataset.act ?? '';
    try { btn.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    if (act === 'fire') {
      if (this.firePointer !== null) return;
      this.firePointer = e.pointerId;
      btn.classList.add('down');
      g.setTouchButton('fire', true);
    } else if (act === 'jump') {
      if (this.jumpPointer !== null) return;
      this.jumpPointer = e.pointerId;
      btn.classList.add('down');
      g.setTouchButton('jump', true);
    } else if (act === 'aim') {
      this.aimOn = !this.aimOn;
      btn.classList.toggle('on', this.aimOn);
      g.setTouchButton('aim', this.aimOn);
      g.audio.sfx('click', { vol: 0.35 });
    } else {
      if (act === 'build' && this.aimOn) {
        this.aimOn = false;
        this.btns.get('aim')?.classList.remove('on');
        g.setTouchButton('aim', false);
      }
      btn.classList.add('down');
      g.touchPress(act as PressName);
      window.setTimeout(() => btn.classList.remove('down'), 120);
    }
  };

  private onRootUp = (e: PointerEvent): void => {
    const g = this.game;
    if (!g) return;
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('.t-btn');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'fire' && e.pointerId === this.firePointer) {
      this.firePointer = null;
      btn.classList.remove('down');
      g.setTouchButton('fire', false);
    } else if (act === 'jump' && e.pointerId === this.jumpPointer) {
      this.jumpPointer = null;
      btn.classList.remove('down');
      g.setTouchButton('jump', false);
    }
  };

  // ------------------------------------------------------------------ hotbar & map taps

  private onHotbarDown = (e: PointerEvent): void => {
    const g = this.game;
    if (!g || !this.visible) return;
    const slot = (e.target as HTMLElement | null)?.closest<HTMLElement>('.slot');
    const parent = slot?.parentElement;
    if (!slot || !parent) return;
    const idx = Array.prototype.indexOf.call(parent.children, slot) as number;
    if (idx < 0) return;
    e.preventDefault();
    e.stopPropagation();
    g.touchHotbar(idx);
  };

  private onMapDown = (e: PointerEvent): void => {
    const g = this.game;
    if (!g || !this.enabled) return;
    if (this.mapEl?.classList.contains('hidden')) return;
    e.preventDefault();
    g.touchPress('map');
  };

  private onWindowBlur = (): void => {
    if (this.game) this.releaseAll();
  };
}
