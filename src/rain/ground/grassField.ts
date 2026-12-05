import {
  groundHeight,
  ISLAND,
  PATHS,
  PLACED,
  PLAZA,
  TRAIL,
  TREES,
} from '../layout';

// Where the lawn grows on the island, worked out from the layout: on the island's
// top, thinning out down the beach, and not on the paths, the plaza or under
// anything that stands on the ground.

const sat = (t: number) => Math.min(1, Math.max(0, t));
const smooth = (t: number) => {
  const s = sat(t);
  return s * s * (3 - 2 * s);
};

/**
 * Distance in metres from (x, z) to the nearest bare ground (a path, the
 * plaza, something standing on the ground): positive on the lawn, negative on
 * the bare ground. A distance rather than a yes or no, so that the lawn's edge
 * can be drawn as a smooth line. `wide` is how much further the bare ground
 * round a built floor reaches here.
 */
function clearance(x: number, z: number, wide: number) {
  // The trail loop.
  const e = Math.hypot(x / TRAIL.rx, z / TRAIL.rz);
  const r = Math.hypot(x, z);
  let d = e > 0 ? Math.abs(e - 1) * (r / e) - TRAIL.width / 2 : 1;
  d = Math.min(d, Math.hypot(x - PLAZA.x, z - PLAZA.z) - PLAZA.radius);
  for (const path of PATHS) {
    for (let i = 0; i < path.length - 1; i++) {
      const [ax, az] = path[i];
      const [bx, bz] = path[i + 1];
      const dx = bx - ax;
      const dz = bz - az;
      // The path ends square, as its strip of ground does: past either end
      // it clears nothing.
      const t = ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz);
      if (t < 0 || t > 1) continue;
      d = Math.min(d, Math.hypot(x - ax - dx * t, z - az - dz * t) - 0.8);
    }
  }
  // Under the tent, the car, the cabin and its eave.
  for (const p of PLACED) {
    // The parasol stands on the plaza, which is already bare.
    if (
      p.sides ||
      p.kind === 'plaza' ||
      p.kind === 'dock' ||
      p.kind === 'bench'
    )
      continue;
    const a = (-p.facing * Math.PI) / 180;
    const dx = x - p.x;
    const dz = z - p.z;
    if (p.dome) {
      d = Math.min(d, Math.hypot(dx, dz) - p.size[0] / 2 - (p.apron ?? 0));
      continue;
    }
    const qx = Math.abs(dx * Math.cos(a) - dz * Math.sin(a)) - p.size[0] / 2;
    const qz = Math.abs(dx * Math.sin(a) + dz * Math.cos(a)) - p.size[2] / 2;
    d = Math.min(
      d,
      Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) +
        Math.min(Math.max(qx, qz), 0) -
        // Something built out over the beach clears the thin grass there
        // for some way round, or a sliver of it is left at its foot.
        (p.floor ? wide : 0)
    );
  }
  for (const t of TREES) {
    d = Math.min(d, Math.hypot(t.x - x, t.z - z) - 0.45 * t.s);
  }
  return d;
}

/** How far round a footing on the beach the thin grass is cleared, metres. */
const FOOT = 1.5;
/** Over this many metres in from its edge the lawn comes up to full height. */
const EDGE = 0.25;

/**
 * How much grass grows at (x, z), 0 to 1. The lawn's edge is where this
 * crosses 0.5; it reaches 1 a little way in from an edge, and thins out
 * gradually down the beach.
 */
export function grassCover(x: number, z: number) {
  const h = groundHeight(x, z);
  // The beach is sand; grass starts partway up it.
  const land = smooth((h - ISLAND.top * 0.5) / (ISLAND.top * 0.4));
  if (land <= 0) return 0;
  return Math.min(
    land,
    sat(0.5 + clearance(x, z, FOOT * (1 - land)) / (2 * EDGE))
  );
}
