import '@fontsource/bangers/400.css';
import '@fontsource/rubik/400.css';
import '@fontsource/rubik/500.css';
import '@fontsource/rubik/600.css';
import '@fontsource/rubik/700.css';
import '@fontsource/rubik/800.css';
import './styles.css';
import * as THREE from 'three';
import { loadAssetPack, type AssetPack } from './assets';
import { World } from './world';
import { AudioEngine } from './audio';
import { Hud } from './hud';
import { MenuScene } from './menu';
import { Game } from './game';
import { HEROES, STORAGE_HERO_KEY, STORAGE_KEY } from './config';
import { icon, ICONS } from './icons';
import { clamp } from './utils';
import { TouchControls } from './touch';

type Mode = 'loading' | 'menu' | 'game';

interface Settings {
  music: number;
  sfx: number;
  soundOn: boolean;
}

function el<T extends HTMLElement = HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error(`Missing UI element #${id}`);
  return e as T;
}

const nextFrame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()));
const delay = (ms: number): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, ms));

let renderer: THREE.WebGLRenderer;
let canvas: HTMLCanvasElement;
let pack: AssetPack | null = null;
let world: World | null = null;
let menu: MenuScene | null = null;
let game: Game | null = null;
let hud: Hud;
let audio: AudioEngine;
let mode: Mode = 'loading';
let settings: Settings = { music: 0.45, sfx: 0.8, soundOn: true };
let heroIndex = 0;
let helpOpen = false;
let last = 0;
const touch = new TouchControls();

// ------------------------------------------------------------------ icons / settings

function applyIcons(): void {
  document.querySelectorAll<HTMLElement>('[data-icon]').forEach((node) => {
    const name = node.dataset.icon ?? '';
    const cls = node.dataset.iconCls ?? '';
    node.innerHTML = icon(name, cls);
    node.removeAttribute('data-icon');
  });
}

function loadSettings(): Settings {
  const def: Settings = { music: 0.45, sfx: 0.8, soundOn: true };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<Settings>;
      return {
        music: clamp(Number(p.music ?? def.music), 0, 1),
        sfx: clamp(Number(p.sfx ?? def.sfx), 0, 1),
        soundOn: p.soundOn !== false,
      };
    }
  } catch {
    // storage can be blocked in private contexts
  }
  return def;
}

function saveSettings(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore
  }
}

function applyVolumes(): void {
  if (!audio) return;
  const on = settings.soundOn;
  audio.setVolumes(on ? settings.music : 0, on ? settings.sfx : 0);
}

function updateMusic(): void {
  if (!audio || !audio.ctx) return;
  if (!settings.soundOn) {
    audio.setMusicMode('off');
    return;
  }
  audio.setMusicMode(mode === 'menu' ? 'menu' : mode === 'game' ? 'match' : 'off');
}

function ensureAudio(): void {
  if (!audio) return;
  audio.unlock();
  applyVolumes();
  updateMusic();
}

function syncSliders(): void {
  for (const [id, val] of [['slider-music', settings.music], ['pause-music', settings.music], ['slider-sfx', settings.sfx], ['pause-sfx', settings.sfx]] as [string, number][]) {
    const input = document.getElementById(id) as HTMLInputElement | null;
    if (input) input.value = String(Math.round(val * 100));
  }
}

function updateSoundUi(): void {
  el('sound-label').textContent = settings.soundOn ? 'Sound on' : 'Sound off';
  const ico = el('btn-sound-ico');
  ico.innerHTML = icon(settings.soundOn ? 'sound' : 'mute');
  applyVolumes();
}

function toggleSound(): void {
  settings.soundOn = !settings.soundOn;
  if (settings.soundOn) ensureAudio();
  else if (audio) {
    audio.setMusicMode('off');
    audio.setWind(0);
    audio.setStorm(0);
  }
  updateSoundUi();
  updateMusic();
  saveSettings();
  audio.sfx('click', { vol: 0.6 });
}

// ------------------------------------------------------------------ menu helpers

function renderHero(animate: boolean): void {
  const h = HEROES[heroIndex];
  el('hero-name').textContent = h.name;
  el('hero-role').textContent = h.role;
  el('hero-blurb').textContent = `“${h.blurb}”`;
  document.documentElement.style.setProperty('--hero-color', h.color);
  document.documentElement.style.setProperty('--hero-color2', h.color2);
  el('hero-dots').innerHTML = HEROES.map((_, i) => `<button class="hero-dot${i === heroIndex ? ' active' : ''}" data-i="${i}" aria-label="Hero ${i + 1}" style="--dot-color:${HEROES[i].color}"></button>`).join('');
  const vit = document.getElementById('vitals-hero');
  if (vit) vit.textContent = h.name.toUpperCase();
  if (menu) menu.setHero(h.char, animate);
  try {
    localStorage.setItem(STORAGE_HERO_KEY, h.char);
  } catch {
    // ignore
  }
}

function selectHero(i: number): void {
  const n = HEROES.length;
  const next = ((i % n) + n) % n;
  if (next === heroIndex) return;
  heroIndex = next;
  audio.sfx('click', { vol: 0.55, rate: 1.12 });
  renderHero(true);
}

function openHelp(open: boolean): void {
  helpOpen = open;
  el('help-modal').classList.toggle('hidden', !open);
  if (open) {
    syncSliders();
    audio.sfx('click', { vol: 0.45 });
  }
}

// ------------------------------------------------------------------ mode switching

function enterMenu(): void {
  touch.unbind();
  if (game) {
    game.dispose();
    game = null;
  }
  mode = 'menu';
  hud.setHudVisible(false);
  hud.setPaused(false, false);
  hud.hideEndScreen();
  hud.setMapOverlay(false);
  hud.clearNameplates();
  openHelp(false);
  el('pause-screen').classList.add('hidden');
  hud.showOnly('menu');
  renderHero(false);
  updateMusic();
  if (audio) {
    audio.setWind(0);
    audio.setStorm(0);
  }
}

function startMatch(): void {
  if (!world || !pack || !hud || !audio || !canvas) return;
  ensureAudio();
  touch.unbind();
  if (game) {
    game.dispose();
    game = null;
  }
  hud.hideEndScreen();
  el('pause-screen').classList.add('hidden');
  openHelp(false);
  const hero = HEROES[heroIndex];
  const vit = document.getElementById('vitals-hero');
  if (vit) vit.textContent = hero.name.toUpperCase();
  game = new Game(canvas, world, pack, audio, hud, { heroChar: hero.char, onEnd: () => { /* end screen handled by game */ } });
  touch.bind(game);
  mode = 'game';
  hud.showOnly('hud');
  game.resize(window.innerWidth / window.innerHeight);
  updateMusic();
  audio.sfx('click', { vol: 0.65, rate: 0.9 });
}

function onResize(): void {
  if (!renderer) return;
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(w, h, false);
  if (menu) menu.onResize(w / h);
  if (game) game.resize(w / h);
}

// ------------------------------------------------------------------ main loop

function loop(now: number): void {
  requestAnimationFrame(loop);
  if (!renderer) return;
  const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
  last = now;
  const time = now / 1000;
  if (mode === 'menu' && menu) {
    menu.update(dt, time);
    renderer.render(menu.scene, menu.camera);
  } else if (mode === 'game' && game) {
    game.update(dt);
    touch.update();
    renderer.render(game.scene, game.camera);
  }
}

// ------------------------------------------------------------------ UI bindings

function bindUi(): void {
  el('btn-play').addEventListener('click', () => {
    ensureAudio();
    audio.sfx('click', { vol: 0.7, rate: 0.92 });
    startMatch();
  });
  el('hero-prev').addEventListener('click', () => selectHero(heroIndex - 1));
  el('hero-next').addEventListener('click', () => selectHero(heroIndex + 1));
  el('hero-dots').addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('.hero-dot');
    if (btn && btn.dataset.i !== undefined) selectHero(Number(btn.dataset.i));
  });
  el('btn-help').addEventListener('click', () => openHelp(true));
  el('btn-help-close').addEventListener('click', () => openHelp(false));
  el('help-modal').addEventListener('click', (e) => { if (e.target === el('help-modal')) openHelp(false); });
  el('btn-sound').addEventListener('click', () => toggleSound());

  const onSlider = (kind: 'music' | 'sfx') => (e: Event) => {
    const input = e.target as HTMLInputElement;
    const v = clamp(Number(input.value) / 100, 0, 1);
    settings[kind] = v;
    if (!settings.soundOn) settings.soundOn = true;
    ensureAudio();
    syncSliders();
    updateSoundUi();
    updateMusic();
    saveSettings();
  };
  for (const id of ['slider-music', 'pause-music']) el(id).addEventListener('input', onSlider('music'));
  for (const id of ['slider-sfx', 'pause-sfx']) el(id).addEventListener('input', onSlider('sfx'));

  el('btn-resume').addEventListener('click', () => { if (game) game.resume(); });
  el('btn-restart').addEventListener('click', () => { ensureAudio(); startMatch(); });
  el('btn-quit').addEventListener('click', () => { audio.sfx('click', { vol: 0.6 }); enterMenu(); });
  el('btn-again').addEventListener('click', () => { ensureAudio(); startMatch(); });
  el('btn-menu').addEventListener('click', () => { audio.sfx('click', { vol: 0.6 }); enterMenu(); });

  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', () => window.setTimeout(onResize, 120));

  // first gesture unlocks WebAudio in browsers that block autoplay
  window.addEventListener('pointerdown', () => { ensureAudio(); }, { once: true });
  window.addEventListener('keydown', (e) => {
    if (mode === 'loading') return;
    if (audio && !audio.ctx) ensureAudio();
    if (mode !== 'menu') return;
    if (helpOpen) {
      if (e.code === 'Escape') openHelp(false);
      return;
    }
    const tgt = e.target as HTMLElement | null;
    if (tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'BUTTON')) return;
    if (e.code === 'ArrowLeft') selectHero(heroIndex - 1);
    else if (e.code === 'ArrowRight') selectHero(heroIndex + 1);
    else if (e.code === 'Enter') {
      ensureAudio();
      audio.sfx('click', { vol: 0.7, rate: 0.92 });
      startMatch();
    }
  });
}

// ------------------------------------------------------------------ boot

async function boot(): Promise<void> {
  canvas = el<HTMLCanvasElement>('scene');
  audio = new AudioEngine();
  hud = new Hud();
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  applyIcons();
  settings = loadSettings();
  const savedHero = (() => { try { return localStorage.getItem(STORAGE_HERO_KEY); } catch { return null; } })();
  const found = HEROES.findIndex((h) => h.char === savedHero);
  heroIndex = found >= 0 ? found : 0;
  audio.setVolumes(settings.soundOn ? settings.music : 0, settings.soundOn ? settings.sfx : 0);
  syncSliders();
  el('sound-label').textContent = settings.soundOn ? 'Sound on' : 'Sound off';
  bindUi();

  hud.showOnly('loading');
  hud.setLoading(0.03, 'Waking the storm…');
  await nextFrame();

  pack = await loadAssetPack((f) => {
    hud.setLoading(0.05 + f * 0.66, `Unpacking island supplies… ${Math.round(f * 100)}%`);
  });
  hud.setLoading(0.74, 'Shaping the island…');
  await nextFrame();

  await Promise.all([
    document.fonts.load('400 64px Bangers').catch(() => undefined),
    document.fonts.load('800 24px Rubik').catch(() => undefined),
  ]);
  await document.fonts.ready.catch(() => undefined);
  await nextFrame();

  const worldScene = new THREE.Scene();
  world = new World(worldScene, pack);
  hud.setLoading(0.9, 'Fuelling the Drop Liner…');
  await nextFrame();

  menu = new MenuScene(pack);
  menu.onResize(window.innerWidth / window.innerHeight);
  renderHero(false);
  hud.setLoading(0.97, 'Polishing the loot beams…');
  await nextFrame();

  hud.setLoading(1, 'Ready!');
  await delay(260);
  enterMenu();
  last = performance.now();
  requestAnimationFrame(loop);
}

// debug / test hook
(window as unknown as { __stormfall: unknown }).__stormfall = {
  get game() { return game; },
  get menu() { return menu; },
  get world() { return world; },
  get pack() { return pack; },
  get hud() { return hud; },
  get audio() { return audio; },
  get mode() { return mode; },
  get renderer() { return renderer; },
  get canvas() { return canvas; },
  get touch() { return touch; },
  HEROES,
  ICONS,
  startMatch,
  enterMenu,
  selectHero,
};

boot().catch((err) => {
  console.error(err);
  const st = document.getElementById('loading-status');
  if (st) st.textContent = `Could not start the game: ${err instanceof Error ? err.message : String(err)}`;
  const scr = document.getElementById('loading-screen');
  if (scr) scr.classList.remove('hidden');
});
