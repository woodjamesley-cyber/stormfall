import * as THREE from 'three';
import {
  BUILD_INFO, BUILD_ORDER, MATERIAL_INFO, MINIMAP_HALF, WEAPONS, rarityOf,
  type BuildPieceType, type MaterialType, type WeaponId,
} from './config';
import { ICONS, icon } from './icons';
import { TAU, clamp, escapeHtml, formatTime } from './utils';
import type { StormManager } from './storm';
import type { Bot } from './bots';

function el<T extends HTMLElement = HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error(`Missing UI element #${id}`);
  return e as T;
}

export interface HotbarWeaponView {
  defId: WeaponId;
  rarity: string;
  mag: number;
  reserve: number;
}

export interface HotbarState {
  weapons: (HotbarWeaponView | null)[];
  activeSlot: number;
  buildMode: boolean;
  buildType: BuildPieceType;
  buildMaterial: MaterialType;
  shieldCells: number;
  medkits: number;
  healing: boolean;
}

export interface MinimapData {
  storm: StormManager;
  playerPos: THREE.Vector3;
  playerYaw: number;
  showPlayer: boolean;
  busT: number;
  busStart: THREE.Vector3;
  busEnd: THREE.Vector3;
  busPos: THREE.Vector3;
  inAir: boolean;
}

export interface EndStats {
  won: boolean;
  placement: number;
  total: number;
  eliminations: number;
  damage: number;
  chests: number;
  materials: number;
  time: number;
  killerName: string;
}

const CARDINALS: Record<number, string> = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };

export class Hud {
  private compassTicks: { el: HTMLElement; angle: number }[] = [];
  private compassHeading: HTMLElement;
  private minimapCtx: CanvasRenderingContext2D;
  private minimapCanvas: HTMLCanvasElement;
  private bigmapCtx: CanvasRenderingContext2D | null = null;
  private bigmapCanvas: HTMLCanvasElement;
  private hotbarSig = '';
  private matsSig = '';
  private vitalsSig = '';
  private bannerTimer = 0;
  private elimTimer = 0;
  private hurtTimer = 0;
  private nameplates = new Map<number, { root: HTMLElement; hp: HTMLElement; sh: HTMLElement; name: HTMLElement }>();
  private stormPill: HTMLElement;
  private killfeed: HTMLElement;
  private toasts: HTMLElement;
  private floatLayer: HTMLElement;
  private matchBanner: HTMLElement;
  private elimBanner: HTMLElement;
  private prompt: HTMLElement;
  private useProgress: HTMLElement;
  private useBar: HTMLElement;
  private useLabel: HTMLElement;
  private dropHint: HTMLElement;
  private dropTitle: HTMLElement;
  private dropSub: HTMLElement;
  private altimeter: HTMLElement;
  private altFill: HTMLElement;
  private altValue: HTMLElement;
  private altLabel: HTMLElement;
  private crosshair: HTMLElement;
  private hitmarker: HTMLElement;
  private scopeOverlay: HTMLElement;
  private stormVignette: HTMLElement;
  private hurtVignette: HTMLElement;
  private speedLines: HTMLElement;
  private captureHint: HTMLElement;
  private mapOverlay: HTMLElement;
  hotbar: HTMLElement;
  materials: HTMLElement;
  hud: HTMLElement;

  constructor() {
    this.hud = el('hud');
    this.compassHeading = el('compass-heading');
    this.stormPill = el('storm-pill');
    this.killfeed = el('killfeed');
    this.toasts = el('toasts');
    this.floatLayer = el('float-layer');
    this.matchBanner = el('match-banner');
    this.elimBanner = el('elim-banner');
    this.prompt = el('interact-prompt');
    this.useProgress = el('use-progress');
    this.useBar = el('use-progress-bar');
    this.useLabel = el('use-progress-label');
    this.dropHint = el('drop-hint');
    this.dropTitle = el('drop-hint-title');
    this.dropSub = el('drop-hint-sub');
    this.altimeter = el('altimeter');
    this.altFill = el('altimeter-fill');
    this.altValue = el('altimeter-value');
    this.altLabel = el('altimeter-label');
    this.crosshair = el('crosshair');
    this.hitmarker = el('hitmarker');
    this.scopeOverlay = el('scope-overlay');
    this.stormVignette = el('storm-vignette');
    this.hurtVignette = el('hurt-vignette');
    this.speedLines = el('speed-lines');
    this.captureHint = el('capture-hint');
    this.mapOverlay = el('map-overlay');
    this.hotbar = el('hotbar');
    this.materials = el('materials');
    this.minimapCanvas = el<HTMLCanvasElement>('minimap');
    this.minimapCtx = this.minimapCanvas.getContext('2d')!;
    this.bigmapCanvas = el<HTMLCanvasElement>('bigmap');
    this.bigmapCtx = this.bigmapCanvas.getContext('2d');
    this.buildCompass();
    this.materials.innerHTML = '';
  }

  private buildCompass(): void {
    const wrap = el('compass-marks');
    wrap.innerHTML = '';
    for (let a = 0; a < 360; a += 15) {
      const d = document.createElement('div');
      d.className = 'compass-tick' + (CARDINALS[a] ? ' major' : '');
      d.innerHTML = CARDINALS[a] ? `<span>${CARDINALS[a]}</span>` : '<i></i>';
      wrap.appendChild(d);
      this.compassTicks.push({ el: d, angle: a });
    }
  }

  // ------------------------------------------------------------------ screens

  setLoading(fraction: number, text: string): void {
    const fill = el('loading-bar-fill');
    fill.style.width = `${Math.round(clamp(fraction, 0, 1) * 100)}%`;
    el('loading-status').textContent = text;
  }

  showOnly(screen: 'loading' | 'menu' | 'hud' | 'end'): void {
    for (const id of ['loading-screen', 'menu-screen', 'hud', 'end-screen']) {
      const node = el(id);
      node.classList.toggle('hidden', id !== (screen === 'hud' ? 'hud' : `${screen}-screen`));
    }
  }

  setHudVisible(visible: boolean): void {
    this.hud.classList.toggle('hidden', !visible);
  }

  setPaused(paused: boolean, inMatch: boolean): void {
    el('pause-screen').classList.toggle('hidden', !(paused && inMatch));
  }

  setHelp(open: boolean): void {
    el('help-modal').classList.toggle('hidden', !open);
  }

  resetMatchUI(): void {
    this.killfeed.innerHTML = '';
    this.toasts.innerHTML = '';
    this.floatLayer.innerHTML = '';
    this.nameplates.clear();
    this.hotbarSig = '';
    this.matsSig = '';
    this.vitalsSig = '';
    this.hotbar.innerHTML = '';
    this.materials.innerHTML = '';
    this.matchBanner.classList.remove('show', 'storm', 'gold', 'danger');
    this.elimBanner.classList.remove('show');
    this.prompt.classList.add('hidden');
    this.useProgress.classList.add('hidden');
    this.mapOverlay.classList.add('hidden');
    this.scopeOverlay.classList.remove('active');
    this.stormVignette.classList.remove('active');
    this.hurtVignette.classList.remove('flash', 'low');
    this.speedLines.classList.remove('active');
    this.captureHint.classList.add('hidden');
    this.altimeter.classList.add('hidden');
    this.dropHint.classList.add('hidden');
    this.hud.classList.remove('is-building');
    this.stormPill.className = 'storm-pill';
    for (const t of this.floatLayer.querySelectorAll('.float-text, .dmg-dir')) t.remove();
  }

  // ------------------------------------------------------------------ top UI

  setCounts(alive: number, kills: number): void {
    el('hud-alive').textContent = String(alive);
    el('hud-kills').textContent = String(kills);
  }

  updateStorm(status: { mode: string; phaseIndex: number; timeLeft: number; main: string; sub: string; urgent: boolean }): void {
    this.stormPill.classList.toggle('urgent', status.urgent);
    this.stormPill.classList.toggle('final', status.mode === 'final');
    el('storm-sub').textContent = status.sub;
    el('storm-timer').textContent = status.main;
    el('storm-phase').textContent = status.mode === 'final' ? 'FINAL' : `ZONE ${status.phaseIndex + 1}/6`;
    if (status.mode === 'wait') {
      this.stormPill.classList.remove('shrinking');
    } else {
      this.stormPill.classList.add('shrinking');
    }
  }

  updateCompass(yaw: number): void {
    const heading = (((yaw * 180) / Math.PI) + 180 + 360 * 4) % 360;
    for (const t of this.compassTicks) {
      const diff = ((t.angle - heading + 540) % 360) - 180;
      const x = diff * 2.35;
      t.el.style.transform = `translate(-50%, 0) translateX(${x}px)`;
      const a = Math.abs(x) > 195 ? 1 - (Math.abs(x) - 195) / 45 : 1;
      t.el.style.opacity = String(clamp(a, 0, 1));
    }
    this.compassHeading.textContent = `${Math.round(heading).toString().padStart(3, '0')}°`;
  }

  addKillFeed(html: string, kind: 'player' | 'other' | 'storm' | 'info'): void {
    const item = document.createElement('div');
    item.className = `kf-item kf-${kind}`;
    item.innerHTML = html;
    this.killfeed.prepend(item);
    // Short landscape screens have less vertical room next to the altimeter.
    const maxItems = window.innerHeight < 480 ? 3 : 5;
    while (this.killfeed.children.length > maxItems) this.killfeed.lastElementChild?.remove();
    window.setTimeout(() => {
      item.classList.add('out');
      window.setTimeout(() => item.remove(), 420);
    }, 6500);
  }

  toast(text: string, color = '#ffffff', iconName?: string): void {
    const item = document.createElement('div');
    item.className = 'toast-item';
    item.innerHTML = `${iconName ? icon(iconName) : ''}<span style="color:${color}">${escapeHtml(text)}</span>`;
    this.toasts.appendChild(item);
    // Keep the toast stack inside the free space above the vitals panel on short screens.
    const maxToasts = window.innerHeight < 480 ? 2 : 5;
    while (this.toasts.children.length > maxToasts) this.toasts.firstElementChild?.remove();
    window.setTimeout(() => {
      item.classList.add('out');
      window.setTimeout(() => item.remove(), 350);
    }, 2400);
  }

  showBanner(text: string, sub = '', style: 'info' | 'storm' | 'gold' | 'danger' = 'info', duration = 3.0): void {
    window.clearTimeout(this.bannerTimer);
    this.matchBanner.className = `match-banner show ${style}`;
    this.matchBanner.innerHTML = `<strong>${text}</strong>${sub ? `<span>${sub}</span>` : ''}`;
    this.bannerTimer = window.setTimeout(() => this.matchBanner.classList.remove('show'), duration * 1000);
  }

  showElimBanner(name: string, remaining: number): void {
    window.clearTimeout(this.elimTimer);
    this.elimBanner.className = 'elim-banner show';
    this.elimBanner.innerHTML = `<div class="elim-top">ELIMINATED</div><div class="elim-name">${escapeHtml(name)}</div><div class="elim-left">${remaining} LEFT</div>`;
    this.elimTimer = window.setTimeout(() => this.elimBanner.classList.remove('show'), 2000);
  }

  // ------------------------------------------------------------------ vitals / hotbar

  updateVitals(hp: number, maxHp: number, shield: number, shieldCells: number, medkits: number, healing: boolean): void {
    const sig = `${Math.ceil(hp)}:${Math.ceil(shield)}:${shieldCells}:${medkits}:${healing}`;
    if (sig === this.vitalsSig) return;
    this.vitalsSig = sig;
    const hpPct = clamp((hp / maxHp) * 100, 0, 100);
    const shPct = clamp(shield, 0, 100);
    el('health-fill').style.width = `${hpPct}%`;
    el('shield-fill').style.width = `${shPct}%`;
    el('health-num').textContent = String(Math.max(0, Math.ceil(hp)));
    el('shield-num').textContent = String(Math.max(0, Math.ceil(shield)));
    el('vitals-shield').classList.toggle('low', shield <= 0);
    el('vitals-health').classList.toggle('low', hp < 35);
    this.hurtVignette.classList.toggle('low', hp < 32 && hp > 0);
    const cellsEl = el('heal-cells');
    cellsEl.innerHTML = `${icon('shieldCell', 'tiny')}<b>${shieldCells}</b>${icon('medkit', 'tiny')}<b>${medkits}</b>`;
    cellsEl.classList.toggle('using', healing);
  }

  renderHotbar(s: HotbarState): void {
    const reserves = '';
    const sig = JSON.stringify([s.activeSlot, s.buildMode, s.buildType, s.buildMaterial, s.shieldCells, s.medkits, s.healing,
      s.weapons.map((w) => (w ? [w.defId, w.rarity, w.mag] : null))]) + reserves;
    if (sig === this.hotbarSig) return;
    this.hotbarSig = sig;
    // Lets CSS hide the redundant "click to capture" hint while the build prompt is shown.
    this.hud.classList.toggle('is-building', s.buildMode);
    if (s.buildMode) {
      let html = `<div class="hotbar-caption"><span>BUILD MODE</span><em>T changes material · Q exits</em></div><div class="slots build-slots">`;
      for (const type of BUILD_ORDER) {
        const info = BUILD_INFO[type];
        const active = type === s.buildType;
        const color = MATERIAL_INFO[s.buildMaterial].color;
        html += `<div class="slot build-slot ${active ? 'active' : ''}" style="--slot-color:${color}">
          <span class="slot-key">${info.key}</span>
          <span class="slot-icon">${ICONS[type]}</span>
          <span class="slot-name">${info.name}</span>
          <span class="slot-sub">10 ${MATERIAL_INFO[s.buildMaterial].name.toLowerCase()}</span>
        </div>`;
      }
      html += `</div>`;
      this.hotbar.innerHTML = html;
      return;
    }
    let html = `<div class="slots weapon-slots">`;
    for (let i = 0; i < 3; i++) {
      const w = s.weapons[i];
      if (!w) {
        html += `<div class="slot empty"><span class="slot-key">${i + 1}</span><span class="slot-icon dim">${ICONS.pistol}</span><span class="slot-name">Empty</span></div>`;
        continue;
      }
      const def = WEAPONS[w.defId];
      const rar = rarityOf(w.rarity);
      const active = s.activeSlot === i;
      html += `<div class="slot weapon-slot ${active ? 'active' : ''}" style="--slot-color:${rar.color}">
        <span class="slot-key">${i + 1}</span>
        <span class="slot-icon">${ICONS[w.defId] ?? ''}</span>
        <span class="slot-name">${def.name}</span>
        <span class="slot-ammo"><b>${w.mag}</b><i>/${w.reserve}</i></span>
        <span class="slot-rarity">${rar.name}</span>
      </div>`;
    }
    html += `<div class="slot slot-tool ${s.activeSlot === -1 ? 'active' : ''}" style="--slot-color:#5fe7ff">
        <span class="slot-key">F</span>
        <span class="slot-icon">${ICONS.pickaxe}</span>
        <span class="slot-name">Harvest Blade</span>
        <span class="slot-sub">Harvest &amp; swing</span>
      </div>
      <div class="slot slot-heal ${s.healing ? 'using' : ''}">
        <span class="slot-key">4</span>
        <span class="slot-icon">${ICONS.shieldCell}</span>
        <span class="slot-name">Heal</span>
        <span class="slot-sub">Shield ×${s.shieldCells} · Med ×${s.medkits}</span>
      </div></div>`;
    this.hotbar.innerHTML = html;
  }

  updateMaterials(mats: Record<MaterialType, number>, active: MaterialType, buildMode: boolean): void {
    const sig = `${mats.wood}:${mats.brick}:${mats.metal}:${active}:${buildMode}`;
    if (sig === this.matsSig) return;
    this.matsSig = sig;
    const order: MaterialType[] = ['wood', 'brick', 'metal'];
    let html = '';
    for (const m of order) {
      const info = MATERIAL_INFO[m];
      html += `<div class="mat-pill ${buildMode && active === m ? 'active' : ''}" style="--mat-color:${info.color}">
        <span class="mat-icon">${ICONS[m]}</span><span class="mat-count">${mats[m]}</span><span class="mat-name">${info.name}</span>
      </div>`;
    }
    if (buildMode) html += `<div class="mat-hint">T — switch material</div>`;
    this.materials.innerHTML = html;
  }

  // ------------------------------------------------------------------ prompts / center

  showPrompt(html: string | null): void {
    if (!html) {
      this.prompt.classList.add('hidden');
      return;
    }
    if (this.prompt.innerHTML !== html) this.prompt.innerHTML = html;
    this.prompt.classList.remove('hidden');
  }

  showUseProgress(fraction: number | null, label = ''): void {
    if (fraction === null) {
      this.useProgress.classList.add('hidden');
      return;
    }
    this.useProgress.classList.remove('hidden');
    this.useBar.style.width = `${clamp(fraction, 0, 1) * 100}%`;
    this.useLabel.textContent = label;
  }

  updateCrosshair(gap: number, enemy: boolean, visible: boolean): void {
    this.crosshair.classList.toggle('hidden-ch', !visible);
    this.crosshair.classList.toggle('enemy', enemy && visible);
    this.crosshair.style.setProperty('--gap', `${gap.toFixed(1)}px`);
  }

  hitMarker(headshot: boolean, kill: boolean): void {
    this.hitmarker.classList.remove('show', 'head', 'kill');
    void this.hitmarker.offsetWidth;
    this.hitmarker.classList.add('show');
    if (headshot) this.hitmarker.classList.add('head');
    if (kill) this.hitmarker.classList.add('kill');
  }

  setScope(on: boolean): void {
    this.scopeOverlay.classList.toggle('active', on);
  }

  setSpeedLines(on: boolean): void {
    this.speedLines.classList.toggle('active', on);
  }

  setStormOverlay(active: boolean): void {
    this.stormVignette.classList.toggle('active', active);
  }

  hurtFlash(): void {
    window.clearTimeout(this.hurtTimer);
    this.hurtVignette.classList.remove('flash');
    void this.hurtVignette.offsetWidth;
    this.hurtVignette.classList.add('flash');
    this.hurtTimer = window.setTimeout(() => this.hurtVignette.classList.remove('flash'), 260);
  }

  /** angle: radians, 0 = hit from directly in front (top of screen), clockwise. */
  damageIndicator(angle: number): void {
    const d = document.createElement('div');
    d.className = 'dmg-dir';
    d.style.transform = `translate(-50%, -50%) rotate(${angle}rad)`;
    d.innerHTML = '<i></i>';
    this.floatLayer.appendChild(d);
    window.setTimeout(() => d.remove(), 1100);
  }

  showDropHint(visible: boolean, title = '', sub = ''): void {
    this.dropHint.classList.toggle('hidden', !visible);
    if (visible) {
      this.dropTitle.innerHTML = title;
      this.dropSub.innerHTML = sub;
    }
  }

  updateAltimeter(visible: boolean, altitude: number, label: string): void {
    this.altimeter.classList.toggle('hidden', !visible);
    if (!visible) return;
    this.altValue.textContent = `${Math.max(0, Math.round(altitude))} m`;
    this.altFill.style.height = `${clamp(altitude / 78, 0, 1) * 100}%`;
    this.altLabel.textContent = label;
  }

  setCaptureHint(visible: boolean): void {
    this.captureHint.classList.toggle('hidden', !visible);
  }

  setMapOverlay(visible: boolean): void {
    this.mapOverlay.classList.toggle('hidden', !visible);
  }

  // ------------------------------------------------------------------ floating text / numbers

  private project(pos: THREE.Vector3, camera: THREE.Camera): { x: number; y: number } | null {
    const v = pos.clone().project(camera);
    if (v.z > 1 || v.z < -1 || Math.abs(v.x) > 1.3 || Math.abs(v.y) > 1.3) return null;
    return { x: (v.x * 0.5 + 0.5) * window.innerWidth, y: (-v.y * 0.5 + 0.5) * window.innerHeight };
  }

  spawnFloatAt(x: number, y: number, text: string, cls: string, color = '#ffffff', size = 18): void {
    const d = document.createElement('div');
    d.className = `float-text ${cls}`;
    d.textContent = text;
    d.style.left = `${x}px`;
    d.style.top = `${y}px`;
    d.style.color = color;
    d.style.fontSize = `${size}px`;
    this.floatLayer.appendChild(d);
    window.setTimeout(() => d.remove(), 950);
  }

  floatText(worldPos: THREE.Vector3, camera: THREE.Camera, text: string, cls: string, color = '#ffffff', size = 18): void {
    const p = this.project(worldPos, camera);
    if (!p) return;
    this.spawnFloatAt(p.x + (Math.random() - 0.5) * 26, p.y + (Math.random() - 0.5) * 12, text, cls, color, size);
  }

  damageNumber(worldPos: THREE.Vector3, camera: THREE.Camera, amount: number, opts: { head?: boolean; shield?: boolean } = {}): void {
    const txt = String(Math.max(1, Math.round(amount)));
    const color = opts.head ? '#ffd23f' : opts.shield ? '#8be9ff' : '#ffffff';
    this.floatText(worldPos, camera, txt, 'dmg-num', color, opts.head ? 26 : 19);
  }

  // ------------------------------------------------------------------ minimap / big map

  private mapPos(x: number, z: number, size: number): [number, number] {
    return [((x + MINIMAP_HALF) / (MINIMAP_HALF * 2)) * size, ((z + MINIMAP_HALF) / (MINIMAP_HALF * 2)) * size];
  }

  private drawMapOn(ctx: CanvasRenderingContext2D, size: number, mapImg: HTMLCanvasElement, d: MinimapData, big: boolean): void {
    const k = size / 440; // scale relative to minimap base
    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, size, size);
    ctx.clip();
    ctx.drawImage(mapImg, 0, 0, size, size);
    const storm = d.storm;
    const [pcx, pcy] = this.mapPos(storm.currentCenter.x, storm.currentCenter.y, size);
    const curR = (storm.currentRadius / (MINIMAP_HALF * 2)) * size;
    const [ncx, ncy] = this.mapPos(storm.nextCenter.x, storm.nextCenter.y, size);
    const nextR = (storm.nextRadius / (MINIMAP_HALF * 2)) * size;

    // storm tint outside the current safe circle
    if (curR < size * 0.8) {
      ctx.fillStyle = 'rgba(86, 34, 190, 0.42)';
      ctx.beginPath();
      ctx.rect(0, 0, size, size);
      ctx.arc(pcx, pcy, curR, 0, TAU, true);
      ctx.fill('evenodd');
    }
    // next zone
    if (nextR > 2) {
      ctx.strokeStyle = 'rgba(98, 243, 255, 0.95)';
      ctx.lineWidth = 2.4 * k;
      ctx.setLineDash([7 * k, 5 * k]);
      ctx.beginPath();
      ctx.arc(ncx, ncy, nextR, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // current safe edge
    if (curR < size * 0.8) {
      ctx.strokeStyle = 'rgba(255,255,255,0.92)';
      ctx.lineWidth = 2.2 * k;
      ctx.beginPath();
      ctx.arc(pcx, pcy, curR, 0, TAU);
      ctx.stroke();
    }

    // bus path
    if (d.busT < 1 && (d.inAir || d.busT < 0.02 || d.showPlayer === false)) {
      const [sx, sy] = this.mapPos(d.busStart.x, d.busStart.z, size);
      const [ex, ey] = this.mapPos(d.busEnd.x, d.busEnd.z, size);
      ctx.strokeStyle = 'rgba(255, 210, 63, 0.9)';
      ctx.lineWidth = 2.2 * k;
      ctx.setLineDash([8 * k, 6 * k]);
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(ex, ey); ctx.stroke();
      ctx.setLineDash([]);
      const [bx, by] = this.mapPos(d.busPos.x, d.busPos.z, size);
      ctx.fillStyle = '#ffd23f';
      ctx.beginPath(); ctx.arc(bx, by, (big ? 8 : 4.6) * k, 0, TAU); ctx.fill();
      ctx.strokeStyle = '#1a2740'; ctx.lineWidth = 2; ctx.stroke();
    }

    // player arrow
    if (d.showPlayer) {
      const [px, py] = this.mapPos(d.playerPos.x, d.playerPos.z, size);
      const r = (big ? 12 : 7.5) * k;
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(Math.PI - d.playerYaw);
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#0c1a30';
      ctx.lineWidth = 2.4 * k;
      ctx.beginPath();
      ctx.moveTo(0, -r);
      ctx.lineTo(r * 0.72, r * 0.8);
      ctx.lineTo(0, r * 0.38);
      ctx.lineTo(-r * 0.72, r * 0.8);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // POI labels: drawn after the player arrow so the text stays readable when you stand on a landmark.
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const p of this.poiList) {
      const [x, y] = this.mapPos(p.x, p.z, size);
      ctx.font = `800 ${Math.round((big ? 15 : 8.5) * (big ? 1 : k))}px Rubik, Arial, sans-serif`;
      ctx.lineWidth = Math.max(2, 3.4 * k);
      ctx.strokeStyle = 'rgba(7, 16, 34, 0.9)';
      ctx.lineJoin = 'round';
      ctx.strokeText(p.name.toUpperCase(), x, y);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(p.name.toUpperCase(), x, y);
    }
    ctx.restore();
  }

  poiList: { name: string; x: number; z: number }[] = [];

  drawMinimap(mapImg: HTMLCanvasElement, d: MinimapData): void {
    this.drawMapOn(this.minimapCtx, this.minimapCanvas.width, mapImg, d, false);
    if (this.bigmapCtx && !this.mapOverlay.classList.contains('hidden')) {
      this.drawMapOn(this.bigmapCtx, this.bigmapCanvas.width, mapImg, d, true);
    }
  }

  // ------------------------------------------------------------------ nameplates

  updateNameplates(bots: Bot[], camera: THREE.Camera, playerPos: THREE.Vector3, visible: boolean, time: number): void {
    const w = window.innerWidth, h = window.innerHeight;
    const seen = new Set<number>();
    for (const bot of bots) {
      if (!visible || !bot.alive || bot.state !== 'ground') continue;
      const dist = Math.hypot(bot.pos.x - playerPos.x, bot.pos.z - playerPos.z);
      const recentHit = time - bot.lastHitAt < 5;
      if (dist > 52 || (dist > 24 && !recentHit)) continue;
      const v = new THREE.Vector3(bot.pos.x, bot.pos.y + 2.18, bot.pos.z).project(camera);
      if (v.z > 1 || v.z < -1 || Math.abs(v.x) > 1.08 || Math.abs(v.y) > 1.08) continue;
      let np = this.nameplates.get(bot.id);
      if (!np) {
        const root = document.createElement('div');
        root.className = 'nameplate';
        root.innerHTML = '<div class="np-name"></div><div class="np-bars"><div class="np-bar np-sh"><i></i></div><div class="np-bar np-hp"><i></i></div></div>';
        this.floatLayer.appendChild(root);
        np = {
          root,
          hp: root.querySelector('.np-hp i') as HTMLElement,
          sh: root.querySelector('.np-sh i') as HTMLElement,
          name: root.querySelector('.np-name') as HTMLElement,
        };
        this.nameplates.set(bot.id, np);
        np.name.textContent = bot.name;
      }
      seen.add(bot.id);
      np.root.style.display = 'flex';
      np.root.style.transform = `translate(-50%, -100%) translate(${(v.x * 0.5 + 0.5) * w}px, ${(-v.y * 0.5 + 0.5) * h}px)`;
      np.root.style.opacity = String(clamp(1.15 - dist / 52, 0.25, 1));
      np.name.textContent = bot.name;
      np.root.classList.toggle('recent', recentHit);
      np.root.classList.toggle('healing', bot.mode === 'heal');
      if (bot.mode === 'heal') np.name.textContent = `${bot.name} · healing`;
      np.hp.style.width = `${clamp((bot.hp / bot.maxHp) * 100, 0, 100)}%`;
      np.sh.style.width = `${clamp(bot.shield, 0, 100)}%`;
      (np.sh.parentElement as HTMLElement).style.opacity = bot.shield > 0 ? '1' : '0.25';
    }
    for (const [id, np] of this.nameplates) {
      if (!seen.has(id)) np.root.style.display = 'none';
    }
  }

  clearNameplates(): void {
    for (const np of this.nameplates.values()) np.root.remove();
    this.nameplates.clear();
  }

  // ------------------------------------------------------------------ end screen

  showEndScreen(s: EndStats): void {
    el('end-title').textContent = s.won ? 'STORM CHAMPION!' : 'ELIMINATED';
    el('end-screen').classList.toggle('victory', s.won);
    el('end-screen').classList.remove('hidden');
    el('end-placement').innerHTML = `<span>#${s.placement}</span><small>of ${s.total}</small>`;
    el('end-subtitle').textContent = s.won
      ? 'You outlasted the storm and every rival on the island.'
      : s.killerName ? `Taken down by ${s.killerName}.` : 'The storm swallowed the island.';
    const stats: [string, string][] = [
      ['ELIMINATIONS', String(s.eliminations)],
      ['DAMAGE DEALT', String(Math.round(s.damage))],
      ['CHESTS OPENED', String(s.chests)],
      ['MATERIALS GATHERED', String(s.materials)],
      ['TIME SURVIVED', formatTime(s.time)],
    ];
    el('end-stats').innerHTML = stats.map(([k, v]) => `<div class="end-stat"><b>${v}</b><span>${k}</span></div>`).join('');
  }

  hideEndScreen(): void {
    el('end-screen').classList.add('hidden');
  }
}
