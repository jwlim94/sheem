// The rain world's layout as data (docs/rain-world.md). Everything the scene,
// the cameras and the developer tools draw comes from here, so a greybox box
// and the model that later replaces it share one set of numbers.
//
// The world is one small island in the sea. Conventions: 1 unit = 1 m. +X is
// east, +Z is south, +Y is up. The origin is the middle of the island at sea
// level. A "facing" is a compass bearing in degrees: 0 = north (-Z),
// 90 = east (+X).

/** Side of the square of ground that is modelled: the island and its shallows. */
export const MAP_SIZE = 80;
export const CHARACTER = { height: 1.4, radius: 0.35, standEye: 1.25 };

export const ISLAND = { rx: 27, rz: 23, top: 2.2 };
export const TRAIL = { rx: 10.5, rz: 9, width: 1.8 };
export const PLAZA = { x: 0, z: 1, radius: 4.5 };
/** The dock's walkable strip over the water. */
export const DOCK = { halfWidth: 1.2, zMin: 18, zMax: 32 };

const sat = (t: number) => Math.min(1, Math.max(0, t));
const smooth = (t: number) => {
  const s = sat(t);
  return s * s * (3 - 2 * s);
};

/** 1 at the shoreline, below 1 on land. The coast wobbles a little. */
function shore(x: number, z: number) {
  const a = Math.atan2(z, x);
  const wobble = 1 + 0.07 * Math.sin(3 * a + 1) + 0.04 * Math.sin(5 * a + 4);
  return Math.hypot(x / ISLAND.rx, z / ISLAND.rz) * wobble;
}

/** Ground height in metres; sea level is 0. */
export function groundHeight(x: number, z: number): number {
  const e = shore(x, z);
  // A flat top where the places stand, a beach down to the water, then the
  // seabed falling away.
  return e < 1
    ? ISLAND.top * smooth((1 - e) / 0.3)
    : -4 * smooth((e - 1) / 0.6);
}

/** The shoreline as a closed loop of points. */
export const COAST: [number, number][] = (() => {
  const out: [number, number][] = [];
  for (let i = 0; i <= 120; i++) {
    const a = (i / 120) * Math.PI * 2;
    let lo = 0;
    let hi = 1.5;
    for (let k = 0; k < 20; k++) {
      const m = (lo + hi) / 2;
      const inside =
        shore(Math.cos(a) * ISLAND.rx * m, Math.sin(a) * ISLAND.rz * m) < 1;
      if (inside) lo = m;
      else hi = m;
    }
    out.push([Math.cos(a) * ISLAND.rx * lo, Math.sin(a) * ISLAND.rz * lo]);
  }
  return out;
})();

export type Posture = 'sit' | 'lie' | 'stand';

export interface Seat {
  id: string;
  label: string;
  /** Eye position in the object's frame: x right, y up from its base, z back. */
  eye: [number, number, number];
  /** Look direction relative to the object's facing, degrees clockwise. */
  yaw: number;
  /** Degrees above the horizon. */
  pitch: number;
  /** How far the head turns either way from the default, degrees. */
  yawRange: number;
  posture: Posture;
}

export type Kind =
  | 'tent'
  | 'car'
  | 'cabin'
  | 'eave'
  | 'bench'
  | 'dock'
  | 'parasol'
  | 'plaza';

export interface Placed {
  id: string;
  kind: Kind;
  label: string;
  x: number;
  z: number;
  facing: number;
  /** width (across), height, length (front to back), metres. */
  size: [number, number, number];
  /** Height of the base above the ground under its centre. */
  lift?: number;
  /** Absolute base height, for things that are not on the ground (the dock). */
  y?: number;
  /**
   * A canopy with this many sides that rises to a point: size[0] is its
   * width from corner to corner, size[1] its rise.
   */
  sides?: number;
  /** A dome: size[0] is its width, size[1] its height. */
  dome?: boolean;
  /** A deck under it that reaches this far out beyond its edge, metres. */
  apron?: number;
  seats: Seat[];
}

const seat = (
  id: string,
  label: string,
  eye: [number, number, number],
  posture: Posture = 'sit',
  yaw = 0,
  pitch = 0,
  yawRange = 100
): Seat => ({ id, label, eye, yaw, pitch, yawRange, posture });

// One of each place around the island's flat top, each looking out to sea.
// Each is a destination in itself, entered alone or with others
// (docs/rain-world.md). Sitting eye heights: 0.75 m on the ground, about 1 m
// on a bench, 1.3 m in the car's seats.
export const PLACED: Placed[] = [
  {
    // The big parasol over the middle of the plaza: the first dry spot on
    // arriving. Its canopy starts twice a character's height above the
    // ground, so it stays out of the views from the seats. Not a seat.
    id: 'parasol',
    kind: 'parasol',
    label: '큰 파라솔',
    x: PLAZA.x,
    z: PLAZA.z,
    facing: 0,
    size: [7, 1.2, 7],
    lift: 3,
    sides: 8,
    seats: [],
  },
  {
    // West: looks at the sunset over the sea.
    id: 'tent',
    kind: 'tent',
    label: '텐트',
    // A dome 6.5 m across, moved a little west so it clears the trail.
    x: -15,
    z: 3,
    facing: 270,
    size: [6.5, 3.25, 6.5],
    dome: true,
    // On a raised deck, so the beds look over the lawn to more of the sea.
    lift: 0.55,
    apron: 0.45,
    // Three beds side by side, each leaned back on a big pillow: low enough
    // to rest, upright enough to see the sea. The middle one comes first.
    seats: [
      seat('tent-middle', '텐트 가운데', [0, 0.78, 0.9], 'lie', 0, 8, 80),
      seat('tent-left', '텐트 왼쪽', [-1.35, 0.78, 0.9], 'lie', 0, 8, 80),
      seat('tent-right', '텐트 오른쪽', [1.35, 0.78, 0.9], 'lie', 0, 8, 80),
    ],
  },
  {
    id: 'car',
    kind: 'car',
    label: '차',
    x: 9,
    z: 12.5,
    facing: 150,
    size: [2.2, 2, 5],
    seats: [
      seat('car-driver', '차 운전석', [-0.5, 1.3, 0.1]),
      seat('car-passenger', '차 조수석', [0.5, 1.3, 0.1]),
      seat('car-back-left', '차 뒷좌석 왼쪽', [-0.5, 1.35, 1.4]),
      seat('car-back-right', '차 뒷좌석 오른쪽', [0.5, 1.35, 1.4]),
    ],
  },
  {
    id: 'cabin',
    kind: 'cabin',
    label: '오두막',
    x: 14,
    z: -3,
    facing: 90,
    size: [9, 3.2, 6],
    seats: [],
  },
  {
    // The tin eave over the cabin's east (sea) side: the moonrise side.
    id: 'cabin-eave',
    kind: 'eave',
    label: '함석 처마',
    x: 18.75,
    z: -3,
    facing: 90,
    size: [9.6, 0.15, 3.5],
    lift: 2.7,
    seats: [
      seat('eave-left', '처마 밑 왼쪽', [-2.4, -1.7, 0.6]),
      seat('eave-middle', '처마 밑 가운데', [0, -1.7, 0.6]),
      seat('eave-right', '처마 밑 오른쪽', [2.4, -1.7, 0.6]),
      seat('eave-stand', '처마 밑 서기', [3.8, -1.45, 0], 'stand'),
    ],
  },
  {
    id: 'bench-north',
    kind: 'bench',
    label: '숲 벤치',
    x: 0,
    z: -13.3,
    facing: 0,
    size: [2.5, 0.57, 0.86],
    seats: [
      seat('bench-north-a', '숲 벤치 왼쪽', [-0.6, 1.16, 0], 'sit', 0, 5),
      seat('bench-north-b', '숲 벤치 오른쪽', [0.6, 1.16, 0], 'sit', 0, 5),
    ],
  },
  {
    id: 'bench-south',
    kind: 'bench',
    label: '바닷가 벤치',
    x: -8.1,
    z: 11.6,
    facing: 215,
    size: [2.5, 0.57, 0.86],
    seats: [
      seat('bench-south-a', '바닷가 벤치 왼쪽', [-0.6, 1.16, 0], 'sit', 0, 5),
      seat('bench-south-b', '바닷가 벤치 오른쪽', [0.6, 1.16, 0], 'sit', 0, 5),
    ],
  },
  {
    id: 'dock',
    kind: 'dock',
    label: '선착장',
    x: 0,
    z: (DOCK.zMin + DOCK.zMax) / 2,
    facing: 180,
    size: [DOCK.halfWidth * 2, 0.25, DOCK.zMax - DOCK.zMin],
    y: 0.35,
    seats: [
      seat('dock-end', '선착장 끝', [
        0,
        1.0,
        -(DOCK.zMax - DOCK.zMin) / 2 + 0.4,
      ]),
    ],
  },
];

export interface SeatView {
  seat: Seat;
  owner: Placed;
  eye: [number, number, number];
  /** Compass bearing of the default look direction, degrees. */
  bearing: number;
}

export const baseHeight = (p: Placed) =>
  p.y ?? groundHeight(p.x, p.z) + (p.lift ?? 0);

/** Every seat with its eye position and look bearing in world space. */
export const SEATS: SeatView[] = PLACED.flatMap((owner) => {
  const a = (-owner.facing * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const y = baseHeight(owner);
  return owner.seats.map((s) => {
    const [lx, ly, lz] = s.eye;
    return {
      seat: s,
      owner,
      eye: [
        owner.x + lx * cos + lz * sin,
        y + ly,
        owner.z - lx * sin + lz * cos,
      ] as [number, number, number],
      bearing: owner.facing + s.yaw,
    };
  });
});

/** Paths as polylines on the ground. */
export const PATHS: [number, number][][] = [
  [
    [0, 1],
    [0, 19],
  ],
];

/** Where the grove grows: the north half of the flat top. */
export const GROVE = { zMax: -5, reach: 0.72 };

/** Deterministic tree positions in the grove, outside the trail loop and clear of the places. */
export const TREES: { x: number; z: number; s: number }[] = (() => {
  let seed = 11;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const out: { x: number; z: number; s: number }[] = [];
  for (let tries = 0; out.length < 26 && tries < 4000; tries++) {
    const x = (rnd() * 2 - 1) * ISLAND.rx;
    const z = -rnd() * ISLAND.rz + 4;
    const s = 0.6 + rnd() * 0.45;
    const e = Math.hypot(x / TRAIL.rx, z / TRAIL.rz);
    if (shore(x, z) > GROVE.reach || z > GROVE.zMax + rnd() * 5) continue;
    if (e < 1.2) continue; // the loop and the open middle stay clear
    if (Math.abs(x) < 2 && z < -11) continue; // the bench's view north
    if (PLACED.some((p) => Math.hypot(p.x - x, p.z - z) < 6.5)) continue;
    if (out.some((t) => Math.hypot(t.x - x, t.z - z) < 3.2)) continue;
    out.push({ x, z, s });
  }
  return out;
})();
