import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';

export const CHAR_IDS = 'abcdefghijklmnopqr'.split('').map((c) => `character-${c}`);

export const CHAR_NAMES: Record<string, string> = {
  'character-a': 'Blaze', 'character-b': 'Moss', 'character-c': 'Nova', 'character-d': 'Rook',
  'character-e': 'Pixel', 'character-f': 'Tango', 'character-g': 'Sage', 'character-h': 'Echo',
  'character-i': 'Ivy', 'character-j': 'Juno', 'character-k': 'Koda', 'character-l': 'Lark',
  'character-m': 'Milo', 'character-n': 'Nori', 'character-o': 'Opal', 'character-p': 'Pax',
  'character-q': 'Quin', 'character-r': 'Remy',
};

export const WEAPON_MODELS = ['blaster-b', 'blaster-d', 'blaster-e', 'blaster-h', 'blaster-l', 'crate-medium', 'crate-small', 'crate-wide'];

export const NATURE_IDS = [
  'tree_oak', 'tree_oak_dark', 'tree_default', 'tree_detailed', 'tree_fat', 'tree_blocks', 'tree_cone',
  'tree_cone_dark', 'tree_palmDetailedTall', 'tree_palm', 'tree_pineTallA_detailed', 'tree_pineRoundC',
  'tree_default_fall', 'tree_detailed_dark', 'rock_largeA', 'rock_largeC', 'rock_largeE', 'rock_tallA',
  'rock_smallA', 'rock_smallC', 'rock_smallFlatA', 'plant_bush', 'plant_bushLarge', 'plant_bushSmall',
  'grass_large', 'grass_leafsLarge', 'flower_redA', 'flower_yellowA', 'flower_purpleA', 'log', 'log_stack',
  'tent_detailedOpen', 'campfire_stones', 'fence_planks', 'sign', 'statue_obelisk', 'cliff_block_rock',
  'cliff_top_rock', 'platform_beach',
];

export interface AssetPack {
  characters: Map<string, GLTF>;
  weapons: Map<string, GLTF>;
  nature: Map<string, GLTF>;
}

function toLitMaterials(scene: THREE.Object3D): void {
  const cache = new Map<THREE.Material, THREE.Material>();
  scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const old = mesh.material as THREE.Material;
    let mat = cache.get(old);
    if (!mat) {
      const basic = old as THREE.MeshBasicMaterial;
      if ((old as unknown as { isMeshBasicMaterial?: boolean }).isMeshBasicMaterial && basic.color) {
        mat = new THREE.MeshLambertMaterial({
          color: basic.color.clone(),
          vertexColors: basic.vertexColors,
          flatShading: true,
          side: basic.side,
          transparent: basic.transparent,
          opacity: basic.opacity,
          alphaTest: basic.alphaTest,
          map: basic.map ?? null,
        });
      } else {
        mat = old;
      }
      cache.set(old, mat);
    }
    mesh.material = mat;
    mesh.castShadow = true;
    mesh.receiveShadow = false;
  });
}

export async function loadAssetPack(onProgress: (fraction: number) => void): Promise<AssetPack> {
  const loader = new GLTFLoader();
  const pack: AssetPack = { characters: new Map(), weapons: new Map(), nature: new Map() };
  const jobs: (() => Promise<void>)[] = [];
  // One retry absorbs a dropped request on slow or flaky mobile connections.
  const load = async (url: string): Promise<GLTF> => {
    try {
      return await loader.loadAsync(url);
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 300));
      return await loader.loadAsync(url);
    }
  };

  for (const id of CHAR_IDS) {
    jobs.push(async () => {
      const gltf = await load(`/models/characters/${id}.glb`);
      gltf.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) {
          m.castShadow = true;
          const mat = m.material as THREE.MeshStandardMaterial;
          if (mat && 'map' in mat && mat.map) mat.map.anisotropy = 4;
        }
      });
      pack.characters.set(id, gltf);
    });
  }
  for (const id of WEAPON_MODELS) {
    jobs.push(async () => {
      const gltf = await load(`/models/weapons/${id}.glb`);
      gltf.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) m.castShadow = true;
      });
      pack.weapons.set(id, gltf);
    });
  }
  for (const id of NATURE_IDS) {
    jobs.push(async () => {
      const gltf = await load(`/models/nature/${id}.glb`);
      toLitMaterials(gltf.scene);
      pack.nature.set(id, gltf);
    });
  }

  let done = 0;
  const total = jobs.length;
  onProgress(0);
  await Promise.all(
    jobs.map(async (job) => {
      await job();
      done++;
      onProgress(done / total);
    }),
  );
  return pack;
}

export interface WeaponModel {
  group: THREE.Group;
  length: number;
  muzzleZ: number;
  height: number;
}

/** Rarity-tinted weapon materials, shared across clones so weapon swaps do not leak materials. */
const weaponTintCache = new Map<string, THREE.Material>();

/** Build a normalized gun model centered on its middle, barrel pointing +Z, scaled to holdScale. */
export function createWeaponModel(pack: AssetPack, modelId: string, scale: number, emissive?: string): WeaponModel {
  const gltf = pack.weapons.get(modelId);
  const group = new THREE.Group();
  if (!gltf) return { group, length: 0.5, muzzleZ: 0.25, height: 0.2 };
  const inner = gltf.scene.clone(true);
  inner.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(inner);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  inner.position.set(-center.x, -center.y, -center.z);
  const scaler = new THREE.Group();
  scaler.add(inner);
  const visualScale = scale * 1.55;
  scaler.scale.setScalar(visualScale);
  group.add(scaler);
  group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      m.castShadow = true;
      if (emissive) {
        const old = m.material as THREE.Material;
        const key = `${old.uuid}:${emissive}`;
        let mat = weaponTintCache.get(key);
        if (!mat) {
          const cloned = old.clone() as THREE.MeshStandardMaterial;
          if ('emissive' in cloned) {
            cloned.emissive = new THREE.Color(emissive);
            cloned.emissiveIntensity = 0.35;
          }
          weaponTintCache.set(key, cloned);
          mat = cloned;
        }
        m.material = mat;
      }
    }
  });
  return { group, length: Math.max(size.x, size.y, size.z) * visualScale, muzzleZ: (size.z / 2) * visualScale, height: size.y * visualScale };
}

export function createCrateModel(pack: AssetPack, id: string, scale = 1): THREE.Group {
  const gltf = pack.weapons.get(id);
  const group = new THREE.Group();
  if (!gltf) return group;
  const inner = gltf.scene.clone(true);
  inner.scale.setScalar(scale);
  inner.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      m.castShadow = true;
      m.receiveShadow = true;
    }
  });
  group.add(inner);
  return group;
}

let pickaxeMats: { handle: THREE.MeshStandardMaterial; head: THREE.MeshStandardMaterial; edge: THREE.MeshStandardMaterial; grip: THREE.MeshStandardMaterial } | null = null;
let pickaxeGeos: { handle: THREE.BufferGeometry; grip: THREE.BufferGeometry; collar: THREE.BufferGeometry; blade: THREE.BufferGeometry; back: THREE.BufferGeometry; front: THREE.BufferGeometry } | null = null;

/** Original harvest blade model (pickaxe-like tool). */
export function createPickaxeModel(): THREE.Group {
  if (!pickaxeMats) {
    pickaxeMats = {
      handle: new THREE.MeshStandardMaterial({ color: 0x6b4a32, roughness: 0.8 }),
      head: new THREE.MeshStandardMaterial({ color: 0xffb52e, roughness: 0.35, metalness: 0.5, emissive: 0x3b2200, emissiveIntensity: 0.4 }),
      edge: new THREE.MeshStandardMaterial({ color: 0x7ff4ff, roughness: 0.25, metalness: 0.4, emissive: 0x1b9db5, emissiveIntensity: 0.7 }),
      grip: new THREE.MeshStandardMaterial({ color: 0x1e2a44, roughness: 0.9 }),
    };
  }
  if (!pickaxeGeos) {
    pickaxeGeos = {
      handle: new THREE.CylinderGeometry(0.028, 0.034, 0.78, 8),
      grip: new THREE.CylinderGeometry(0.038, 0.038, 0.22, 8),
      collar: new THREE.BoxGeometry(0.13, 0.12, 0.13),
      blade: new THREE.TorusGeometry(0.2, 0.052, 6, 12, Math.PI * 1.05),
      back: new THREE.ConeGeometry(0.07, 0.22, 4),
      front: new THREE.ConeGeometry(0.06, 0.16, 4),
    };
  }
  const g = new THREE.Group();
  const handle = new THREE.Mesh(pickaxeGeos.handle, pickaxeMats.handle);
  handle.position.y = 0.22;
  const grip = new THREE.Mesh(pickaxeGeos.grip, pickaxeMats.grip);
  grip.position.y = -0.08;
  const collar = new THREE.Mesh(pickaxeGeos.collar, pickaxeMats.head);
  collar.position.y = 0.58;
  const blade = new THREE.Mesh(pickaxeGeos.blade, pickaxeMats.edge);
  blade.position.set(0.02, 0.54, 0);
  blade.rotation.z = Math.PI * 0.52;
  blade.scale.set(1, 0.8, 0.72);
  const back = new THREE.Mesh(pickaxeGeos.back, pickaxeMats.head);
  back.position.set(0, 0.58, -0.16);
  back.rotation.x = -Math.PI / 2;
  const front = new THREE.Mesh(pickaxeGeos.front, pickaxeMats.head);
  front.position.set(0, 0.58, 0.12);
  front.rotation.x = Math.PI / 2;
  g.add(handle, grip, collar, blade, back, front);
  g.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) m.castShadow = true;
  });
  return g;
}
