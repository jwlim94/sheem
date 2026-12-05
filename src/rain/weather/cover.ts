import {
  ClampToEdgeWrapping,
  DataTexture,
  LinearFilter,
  RGBAFormat,
  UnsignedByteType,
} from 'three';
import { baseHeight, groundHeight, MAP_SIZE, PLACED } from '../layout';
import { grassCover } from '../ground/grassField';
import { PILE_HEIGHT } from '../ground/turf';

// Where rain stops, and on what: the height of whatever a falling drop meets
// first at each point of the map, be it the sea, the ground, the dock or a
// roof, and what kind of surface that is. Rain is not drawn below the height,
// which is what keeps the inside of the tent, the car and the space under the
// eave dry; the kind of surface decides how a drop lands (Rain.tsx).

/** The tallest height the map can store, metres. */
export const STOP_MAX = 11;
const CELLS = 320; // 0.25 m per cell

/**
 * The leaves of a tree, seen from above: a square grid of cells over the
 * crown. The tree hands this over once its leaves are hung (ShadeTree.tsx).
 */
export interface Canopy {
  /** The middle of the grid on the map. */
  x: number;
  z: number;
  /** How wide one cell is, metres, and how many cells there are a side. */
  cell: number;
  cells: number;
  /** Leaves over each cell. */
  count: Uint16Array;
  /** The height of the highest leaf over each cell, metres above the sea. */
  top: Float32Array;
}

/** Below this height the bare ground is sand, metres above the sea. */
const SAND_TOP = 2.02;
/** How many leaves over a cell shut the rain out of it altogether. */
const CLOSED = 10;

let canopy: Canopy | null = null;
const watchers = new Set<() => void>();

/** Sets, or with null takes away, the leaves that keep rain off the map. */
export function setCanopy(next: Canopy | null) {
  canopy = next;
  watchers.forEach((tell) => tell());
}

/** Calls back whenever the leaves change. Returns how to stop. */
export function watchCanopy(tell: () => void) {
  watchers.add(tell);
  return () => void watchers.delete(tell);
}

/**
 * The height of the leaves a drop at (x, z) meets, or 0 where it falls
 * through. Thick leaves stop it all; where they are thin, some spots let
 * the rain through and some do not, the same spots every time.
 */
function leavesOver(x: number, z: number) {
  if (!canopy) return 0;
  const half = (canopy.cells * canopy.cell) / 2;
  const i = Math.floor((x - canopy.x + half) / canopy.cell);
  const j = Math.floor((z - canopy.z + half) / canopy.cell);
  if (i < 0 || j < 0 || i >= canopy.cells || j >= canopy.cells) return 0;
  const k = j * canopy.cells + i;
  const luck = Math.abs(Math.sin(i * 127.1 + j * 311.7) * 43758.5453) % 1;
  return canopy.count[k] >= CLOSED * (0.15 + 0.85 * luck) ? canopy.top[k] : 0;
}

/** What a drop falling at (x, z) lands on. */
export function landing(x: number, z: number) {
  let height = Math.max(0, groundHeight(x, z));
  let roof = false;
  let built = false;
  for (const p of PLACED) {
    if (p.kind === 'plaza') continue;
    const a = (-p.facing * Math.PI) / 180;
    const dx = x - p.x;
    const dz = z - p.z;
    const lx = dx * Math.cos(a) - dz * Math.sin(a);
    const lz = dx * Math.sin(a) + dz * Math.cos(a);
    // How far out the spot is, 1 at the edge, for a canopy with sides.
    let out = 0;
    if (p.sides) {
      const step = (Math.PI * 2) / p.sides;
      const turn = ((Math.atan2(lz, lx) % step) + step) % step;
      const edge =
        ((p.size[0] / 2) * Math.cos(step / 2)) / Math.cos(turn - step / 2);
      out = Math.hypot(lx, lz) / edge;
    }
    if (p.dome) out = Math.hypot(lx, lz) / (p.size[0] / 2);
    const under =
      p.sides || p.dome
        ? out <= 1
        : Math.abs(lx) <= p.size[0] / 2 && Math.abs(lz) <= p.size[2] / 2;
    // The deck round a dome, beyond its edge: boards at the dome's base.
    const apron =
      !!p.dome && !!p.apron && !under && out <= 1 + p.apron / (p.size[0] / 2);
    if (under || apron) {
      // A canopy slopes straight down to its edge; a dome curves down.
      const rise = apron ? 0 : p.dome ? Math.sqrt(1 - out * out) : 1 - out;
      // A gabled roof slopes from its ridge down to its two long edges.
      const top =
        baseHeight(p) +
        (p.gable === undefined
          ? p.size[1] * rise
          : p.gable +
            (p.size[1] - p.gable) * (1 - Math.abs(lz) / (p.size[2] / 2)));
      if (top >= height) {
        height = top;
        built = true;
        // The dock and the benches are boards; the rest are roofs.
        roof = !apron && p.kind !== 'dock' && p.kind !== 'bench';
      }
    }
  }
  // Leaves above everything else there: the drop ends on them, unseen.
  const leaves = leavesOver(x, z);
  if (leaves > height)
    return { height: leaves, roof: false, lawn: 0, soft: 0, leaves };
  // How much of the spot is lawn; a drop there lands on top of the pile.
  const lawn = built ? 0 : grassCover(x, z) >= 0.5 ? 1 : 0;
  // Sand swallows a drop as the lawn does: the beach, which is the bare
  // slope between the island's flat top and the water (ground/turf.ts).
  const sand = !built && !lawn && height > 0.02 && height < SAND_TOP ? 1 : 0;
  return {
    height: height + lawn * PILE_HEIGHT * 0.8,
    roof,
    lawn,
    soft: Math.max(lawn, sand),
    leaves: 0,
  };
}

/**
 * `landing` over the whole map as a texture. Red: the height, 0..1 =
 * 0..STOP_MAX metres. Green: 1 on soft ground, the lawn and the sand, which
 * swallow a drop. Blue: 1 on a roof. Alpha: 0
 * where the drop ends on leaves and makes no splash, 1 elsewhere.
 */
export function landingMap() {
  const t = new DataTexture(
    new Uint8Array(CELLS * CELLS * 4),
    CELLS,
    CELLS,
    RGBAFormat,
    UnsignedByteType
  );
  t.magFilter = t.minFilter = LinearFilter;
  t.wrapS = t.wrapT = ClampToEdgeWrapping;
  fillLandingMap(t);
  return t;
}

/** Works the map out again, after the leaves have changed. */
export function fillLandingMap(t: DataTexture) {
  const data = t.image.data as Uint8Array;
  for (let j = 0; j < CELLS; j++) {
    for (let i = 0; i < CELLS; i++) {
      const x = ((i + 0.5) / CELLS - 0.5) * MAP_SIZE;
      const z = ((j + 0.5) / CELLS - 0.5) * MAP_SIZE;
      const at = landing(x, z);
      const k = (j * CELLS + i) * 4;
      data[k] = Math.round((Math.min(STOP_MAX, at.height) / STOP_MAX) * 255);
      data[k + 1] = at.soft * 255;
      data[k + 2] = at.roof ? 255 : 0;
      data[k + 3] = at.leaves > 0 ? 0 : 255;
    }
  }
  t.needsUpdate = true;
}
