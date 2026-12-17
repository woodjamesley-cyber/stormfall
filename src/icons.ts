/* Original inline SVG icons. Simple, bold, readable at HUD size. */

const svg = (body: string, viewBox = '0 0 64 64') =>
  `<svg viewBox="${viewBox}" xmlns="http://www.w3.org/2000/svg" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const ICONS: Record<string, string> = {
  pickaxe: svg('<path d="M14 8 L26 20" stroke-width="6"/><path d="M12 50 L40 22" stroke-width="5"/><path d="M26 12 C40 14 52 24 54 40 L45 34 C43 26 37 21 29 20 Z" fill="currentColor"/>'),
  pistol: svg('<path d="M12 22 H52 V36 H38 L34 50 H22 L26 36 H12 Z" fill="currentColor"/><path d="M20 28 H34" stroke-width="3"/>'),
  smg: svg('<path d="M8 24 H54 V36 H44 V44 H38 V36 H30 V52 H20 V36 H8 Z" fill="currentColor"/><path d="M10 18 H24 V24 H10 Z" fill="currentColor"/><path d="M48 36 H56 V50 H48 Z" fill="currentColor"/>'),
  ar: svg('<path d="M4 26 H58 V36 H46 V44 H38 V36 H28 L24 52 H14 L18 36 H4 Z" fill="currentColor"/><path d="M8 20 H26 V26 H8 Z" fill="currentColor"/><path d="M34 18 H44 V26 H34 Z" fill="currentColor"/>'),
  shotgun: svg('<path d="M4 24 H60 V34 H40 V40 H34 V34 H22 L18 50 H8 L12 34 H4 Z" fill="currentColor"/><path d="M28 34 H40 V42 H28 Z" fill="currentColor"/><path d="M6 18 H20 V24 H6 Z" fill="currentColor"/>'),
  sniper: svg('<path d="M2 28 H62 V36 H46 V42 H36 V36 H26 L22 52 H12 L16 36 H2 Z" fill="currentColor"/><path d="M20 16 H44 V26 H20 Z" fill="currentColor"/><path d="M26 16 V10 H38 V16" stroke-width="3"/>'),
  shield: svg('<path d="M32 6 L54 14 V32 C54 46 44 55 32 60 C20 55 10 46 10 32 V14 Z" fill="currentColor"/><path d="M32 18 V44 M22 28 H42" stroke="#0b1526" stroke-width="4"/>'),
  shieldCell: svg('<rect x="22" y="14" width="20" height="42" rx="6" fill="currentColor"/><rect x="26" y="6" width="12" height="10" rx="3" fill="currentColor"/><path d="M33 24 L27 36 H32 L29 46 L38 32 H33 Z" stroke="#0b1526" stroke-width="2.5" fill="none"/>'),
  medkit: svg('<rect x="8" y="16" width="48" height="36" rx="7" fill="currentColor"/><path d="M24 16 V10 H40 V16" stroke-width="4"/><path d="M32 24 V44 M22 34 H42" stroke="#0b1526" stroke-width="5"/>'),
  wood: svg('<rect x="8" y="14" width="40" height="16" rx="6" fill="currentColor" transform="rotate(-8 28 22)"/><rect x="14" y="34" width="42" height="16" rx="6" fill="currentColor" transform="rotate(6 35 42)"/><circle cx="15" cy="21" r="3" fill="#0b1526"/><circle cx="49" cy="45" r="3" fill="#0b1526"/>'),
  brick: svg('<rect x="6" y="12" width="24" height="16" rx="3" fill="currentColor"/><rect x="34" y="12" width="24" height="16" rx="3" fill="currentColor"/><rect x="20" y="34" width="24" height="16" rx="3" fill="currentColor"/><rect x="6" y="34" width="10" height="16" rx="2" fill="currentColor"/><rect x="48" y="34" width="10" height="16" rx="2" fill="currentColor"/>'),
  metal: svg('<path d="M10 20 L32 10 L54 20 L54 44 L32 54 L10 44 Z" fill="currentColor"/><path d="M10 20 L32 30 L54 20 M32 30 V54" stroke="#0b1526" stroke-width="3"/>'),
  wall: svg('<rect x="8" y="10" width="48" height="44" rx="4" fill="currentColor"/><path d="M8 24 H56 M8 38 H56 M24 10 V24 M40 24 V38 M24 38 V54" stroke="#0b1526" stroke-width="3"/>'),
  floor: svg('<path d="M6 40 L24 20 H58 L40 40 Z" fill="currentColor"/><path d="M6 40 V48 L40 48 L58 28 V20" stroke="currentColor" stroke-width="4"/>'),
  ramp: svg('<path d="M6 54 L6 14 L52 44 L52 54 Z" fill="currentColor"/><path d="M16 54 V22 M27 54 V29 M38 54 V36" stroke="#0b1526" stroke-width="3"/>'),
  roof: svg('<path d="M4 46 L32 10 L60 46 Z" fill="currentColor"/><path d="M18 46 L32 28 L46 46" stroke="#0b1526" stroke-width="3"/>'),
  skull: svg('<path d="M14 30 C14 16 24 8 32 8 C40 8 50 16 50 30 C50 38 46 42 42 44 V52 H22 V44 C18 42 14 38 14 30 Z" fill="currentColor"/><circle cx="24" cy="30" r="4" fill="#0b1526"/><circle cx="40" cy="30" r="4" fill="#0b1526"/><path d="M28 44 H36 M28 48 V53 M36 48 V53" stroke="#0b1526" stroke-width="3"/>'),
  storm: svg('<path d="M36 4 L14 34 H30 L26 60 L52 26 H36 Z" fill="currentColor"/>'),
  chest: svg('<rect x="8" y="26" width="48" height="28" rx="4" fill="currentColor"/><path d="M8 30 C8 18 16 12 32 12 C48 12 56 18 56 30" stroke="currentColor" stroke-width="5"/><rect x="27" y="28" width="10" height="12" rx="2" fill="#0b1526"/>'),
  stormEye: svg('<circle cx="32" cy="32" r="22" stroke="currentColor" stroke-width="5"/><circle cx="32" cy="32" r="10" fill="currentColor"/><path d="M32 4 V12 M32 52 V60 M4 32 H12 M52 32 H60" stroke-width="4"/>'),
  arrowRight: svg('<path d="M10 32 H52 M36 14 L54 32 L36 50" stroke-width="6"/>'),
  sound: svg('<path d="M8 24 H20 L34 12 V52 L20 40 H8 Z" fill="currentColor"/><path d="M42 22 C48 28 48 36 42 42 M50 14 C60 24 60 40 50 50"/>'),
  mute: svg('<path d="M8 24 H20 L34 12 V52 L20 40 H8 Z" fill="currentColor"/><path d="M44 24 L58 40 M58 24 L44 40"/>'),
};

export function icon(name: string, cls = ''): string {
  return `<span class="icon ${cls}">${ICONS[name] ?? ''}</span>`;
}
