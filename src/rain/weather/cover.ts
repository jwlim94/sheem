import {
  ClampToEdgeWrapping,
  DataTexture,
  LinearFilter,
  RedFormat,
  UnsignedByteType,
} from 'three';
import { baseHeight, groundHeight, MAP_SIZE, PLACED } from '../layout';

// Where rain stops: the height of whatever a falling drop meets first at each
// point of the map, be it the sea, the ground, the dock or a roof. Rain is
// not drawn below it, which is what keeps the inside of the tent, the car and
// the space under the eave dry.

/** The tallest height the map can store, metres. */
export const STOP_MAX = 8;
const CELLS = 320; // 0.25 m per cell

/** The top of the first thing a drop falling at (x, z) lands on. */
export function stopHeight(x: number, z: number) {
  let h = Math.max(0, groundHeight(x, z));
  for (const p of PLACED) {
    if (p.kind === 'plaza') continue;
    const a = (-p.facing * Math.PI) / 180;
    const dx = x - p.x;
    const dz = z - p.z;
    const lx = dx * Math.cos(a) - dz * Math.sin(a);
    const lz = dx * Math.sin(a) + dz * Math.cos(a);
    if (Math.abs(lx) <= p.size[0] / 2 && Math.abs(lz) <= p.size[2] / 2) {
      h = Math.max(h, baseHeight(p) + p.size[1]);
    }
  }
  return h;
}

/** `stopHeight` over the whole map as a texture, 0..1 = 0..STOP_MAX metres. */
export function stopHeightMap() {
  const data = new Uint8Array(CELLS * CELLS);
  for (let j = 0; j < CELLS; j++) {
    for (let i = 0; i < CELLS; i++) {
      const x = ((i + 0.5) / CELLS - 0.5) * MAP_SIZE;
      const z = ((j + 0.5) / CELLS - 0.5) * MAP_SIZE;
      const h = Math.min(STOP_MAX, stopHeight(x, z));
      data[j * CELLS + i] = Math.round((h / STOP_MAX) * 255);
    }
  }
  const t = new DataTexture(data, CELLS, CELLS, RedFormat, UnsignedByteType);
  t.magFilter = t.minFilter = LinearFilter;
  t.wrapS = t.wrapT = ClampToEdgeWrapping;
  t.needsUpdate = true;
  return t;
}
