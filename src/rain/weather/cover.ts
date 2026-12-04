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
export const STOP_MAX = 8;
const CELLS = 320; // 0.25 m per cell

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
      const top = baseHeight(p) + p.size[1] * rise;
      if (top >= height) {
        height = top;
        built = true;
        // The dock and the benches are boards; the rest are roofs.
        roof = !apron && p.kind !== 'dock' && p.kind !== 'bench';
      }
    }
  }
  // How much of the spot is lawn; a drop there lands on top of the pile.
  const lawn = built ? 0 : grassCover(x, z) >= 0.5 ? 1 : 0;
  return { height: height + lawn * PILE_HEIGHT * 0.8, roof, lawn };
}

/**
 * `landing` over the whole map as a texture. Red: the height, 0..1 =
 * 0..STOP_MAX metres. Green: 1 on the lawn. Blue: 1 on a roof.
 */
export function landingMap() {
  const data = new Uint8Array(CELLS * CELLS * 4);
  for (let j = 0; j < CELLS; j++) {
    for (let i = 0; i < CELLS; i++) {
      const x = ((i + 0.5) / CELLS - 0.5) * MAP_SIZE;
      const z = ((j + 0.5) / CELLS - 0.5) * MAP_SIZE;
      const at = landing(x, z);
      const k = (j * CELLS + i) * 4;
      data[k] = Math.round((Math.min(STOP_MAX, at.height) / STOP_MAX) * 255);
      data[k + 1] = at.lawn * 255;
      data[k + 2] = at.roof ? 255 : 0;
      data[k + 3] = 255;
    }
  }
  const t = new DataTexture(data, CELLS, CELLS, RGBAFormat, UnsignedByteType);
  t.magFilter = t.minFilter = LinearFilter;
  t.wrapS = t.wrapT = ClampToEdgeWrapping;
  t.needsUpdate = true;
  return t;
}
