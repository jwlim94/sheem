import { useMemo, useRef, type ReactNode } from 'react';
import { Html, Line } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { Vector3 } from 'three';
import {
  baseHeight,
  COAST,
  GROVE,
  ISLAND,
  groundHeight,
  MAP_SIZE,
  PLACED,
  PLAZA,
  SEATS,
  TRAIL,
} from '../layout';
import { devState } from './devState';

export interface OverlayFlags {
  grid: boolean;
  axes: boolean;
  zones: boolean;
  seats: boolean;
  labels: boolean;
}

type P3 = [number, number, number];
const drape = (pts: [number, number][], lift = 0.35): P3[] =>
  pts.map(([x, z]) => [x, Math.max(groundHeight(x, z), 0) + lift, z]);

const ellipse = (rx: number, rz: number, cx = 0, cz = 0, n = 96) => {
  const out: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    out.push([cx + Math.cos(a) * rx, cz + Math.sin(a) * rz]);
  }
  return out;
};

const ZONES: {
  name: string;
  color: string;
  pts: [number, number][];
  at: [number, number];
}[] = [
  { name: '해안선', color: '#7fb4ff', pts: COAST, at: [0, ISLAND.rz + 3] },
  {
    name: '나무 아래',
    color: '#7ddc7a',
    pts: ellipse(
      GROVE.glade.radius,
      GROVE.glade.radius,
      GROVE.glade.x,
      GROVE.glade.z,
      32
    ),
    at: [GROVE.glade.x, GROVE.glade.z],
  },
  {
    name: '광장',
    color: '#ffcf70',
    pts: ellipse(PLAZA.radius, PLAZA.radius, PLAZA.x, PLAZA.z, 48),
    at: [PLAZA.x, PLAZA.z],
  },
  {
    name: '둘레길',
    color: '#ffe2a8',
    pts: ellipse(TRAIL.rx, TRAIL.rz),
    at: [TRAIL.rx, 0],
  },
];

const tag: React.CSSProperties = {
  font: '11px/1.3 ui-monospace, monospace',
  color: '#fff',
  background: 'rgba(10,16,24,0.72)',
  padding: '2px 5px',
  borderRadius: 3,
  whiteSpace: 'nowrap',
  pointerEvents: 'none',
  textAlign: 'center',
};

const toTag = new Vector3();
const lookDir = new Vector3();

/** A screen-space label. Html still projects a point that is behind the
 *  camera, so this hides it there. */
function Tag({
  position,
  distanceFactor,
  children,
}: {
  position: P3;
  distanceFactor?: number;
  children: ReactNode;
}) {
  const el = useRef<HTMLDivElement>(null);
  useFrame(({ camera }) => {
    if (!el.current) return;
    toTag.set(...position).sub(camera.position);
    const ahead = toTag.dot(camera.getWorldDirection(lookDir)) > 0.5;
    el.current.style.display = ahead ? '' : 'none';
  });
  return (
    <Html
      position={position}
      center
      distanceFactor={distanceFactor}
      zIndexRange={[10, 0]}
    >
      <div ref={el}>{children}</div>
    </Html>
  );
}

/** Reports the renderer's per-frame cost to the developer panel. */
function RenderInfo() {
  const gl = useThree((s) => s.gl);
  useFrame(() => {
    devState.calls = gl.info.render.calls;
    devState.triangles = gl.info.render.triangles;
  });
  return null;
}

export function DevOverlays({
  grid,
  axes,
  zones,
  seats,
  labels,
}: OverlayFlags) {
  const zoneLines = useMemo(() => ZONES.map((z) => drape(z.pts)), []);
  const seatLines = useMemo(
    () =>
      SEATS.map((v) => {
        const a = (v.bearing * Math.PI) / 180;
        const up = Math.sin((v.seat.pitch * Math.PI) / 180);
        const flat = Math.cos((v.seat.pitch * Math.PI) / 180);
        const tip: P3 = [
          v.eye[0] + Math.sin(a) * flat * 3,
          v.eye[1] + up * 3,
          v.eye[2] - Math.cos(a) * flat * 3,
        ];
        return [v.eye, tip] as P3[];
      }),
    []
  );
  return (
    <>
      <RenderInfo />
      {grid && (
        // 5 m cells, a heavier line every 10 m, at sea level.
        <>
          <gridHelper
            args={[MAP_SIZE, 16, '#ffffff', '#93a4b8']}
            position-y={0.02}
          />
          <gridHelper
            args={[MAP_SIZE, 8, '#ffffff', '#ffffff']}
            position-y={0.03}
          />
        </>
      )}
      {axes && <axesHelper args={[5]} position-y={0.1} />}
      {zones &&
        ZONES.map((z, i) => (
          <group key={z.name}>
            <Line points={zoneLines[i]} color={z.color} lineWidth={2} />
            <Tag
              position={[
                z.at[0],
                Math.max(groundHeight(...z.at), 0) + 2.5,
                z.at[1],
              ]}
            >
              <div style={{ ...tag, color: z.color, fontSize: 13 }}>
                {z.name}
              </div>
            </Tag>
          </group>
        ))}
      {seats &&
        SEATS.map((v, i) => (
          <group key={v.seat.id}>
            <mesh position={v.eye}>
              <sphereGeometry args={[0.12, 10, 8]} />
              <meshBasicMaterial color="#ff4fd8" />
            </mesh>
            <Line points={seatLines[i]} color="#ff4fd8" lineWidth={2} />
          </group>
        ))}
      {labels &&
        PLACED.map((p) => (
          <Tag
            key={p.id}
            position={[p.x, baseHeight(p) + p.size[1] + 0.8, p.z]}
            distanceFactor={22}
          >
            <div style={tag}>
              {p.label}
              <br />
              {p.size.join(' × ')} m · 바닥 {baseHeight(p).toFixed(1)} m
            </div>
          </Tag>
        ))}
    </>
  );
}
