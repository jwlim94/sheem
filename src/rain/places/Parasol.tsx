import { useEffect, useMemo } from 'react';
import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Matrix4,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { baseHeight, type Placed } from '../layout';

// The big parasol over the plaza, built in code (docs/rain-assets.md): a
// shallow canopy of flat panels pulled tight over thin metal ribs, a slim
// pole and a low base. Strips of light run under the ribs and the struts,
// with a small lamp where they meet. Its sizes come from the layout, so the
// canopy is exactly where the rain stops.

const CANVAS = '#e8e5de';
const METAL = '#34373c';
const GLOW = '#ffd9a3';

/** How far the rim is cut in between two rib tips, as a part of the radius. */
const SCALLOP = 0.05;

/** The canopy: one flat panel per side, creased along the ribs. */
function canopyGeometry(sides: number, radius: number, height: number) {
  const U = 6;
  const V = 5;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let k = 0; k < sides; k++) {
    const a0 = (k / sides) * Math.PI * 2;
    const a1 = ((k + 1) / sides) * Math.PI * 2;
    const start = pos.length / 3;
    for (let j = 0; j <= V; j++) {
      const v = j / V;
      for (let i = 0; i <= U; i++) {
        const u = i / U;
        const cut = 1 - SCALLOP * 4 * u * (1 - u) * v * v;
        const x = (Math.cos(a0) * (1 - u) + Math.cos(a1) * u) * radius;
        const z = (Math.sin(a0) * (1 - u) + Math.sin(a1) * u) * radius;
        pos.push(x * v * cut, height * (1 - v), z * v * cut);
        // Seen from above, for the map of the light coming through.
        uv.push(
          0.5 + (x * v * cut) / (radius * 2),
          0.5 + (z * v * cut) / (radius * 2)
        );
      }
    }
    for (let j = 0; j < V; j++) {
      for (let i = 0; i < U; i++) {
        const a = start + j * (U + 1) + i;
        const b = a + U + 1;
        idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const UP = new Vector3(0, 1, 0);

/** A straight bar from a to b. */
function bar(a: Vector3, b: Vector3, width: number, depth: number) {
  const g = new BoxGeometry(width, depth, a.distanceTo(b));
  const m = new Matrix4().lookAt(a, b, UP);
  m.setPosition(a.clone().add(b).multiplyScalar(0.5));
  return g.applyMatrix4(m);
}

function merged(parts: BufferGeometry[]) {
  const g = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  return g;
}

/** A soft round glow, for the lamp's halo. */
function haloTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d')!;
  const fill = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  fill.addColorStop(0, 'rgba(255,255,255,1)');
  fill.addColorStop(0.25, 'rgba(255,255,255,0.35)');
  fill.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, 64, 64);
  return new CanvasTexture(c);
}

/**
 * How much of the lamps' light comes through the cloth, seen from above:
 * most over the lamp in the middle, less toward the rim, with a soft line
 * over each strip of light.
 */
function shineTexture(sides: number) {
  const n = 256;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const ctx = c.getContext('2d')!;
  const fill = ctx.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
  fill.addColorStop(0, '#d8d8d8');
  fill.addColorStop(0.45, '#8a8a8a');
  fill.addColorStop(1, '#4a4a4a');
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, n, n);
  ctx.strokeStyle = 'rgba(255,255,255,0.5)';
  ctx.lineWidth = 3;
  ctx.shadowColor = '#fff';
  ctx.shadowBlur = 10;
  for (let k = 0; k < sides; k++) {
    const a = (k / sides) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(n / 2 + Math.cos(a) * n * 0.25, n / 2 + Math.sin(a) * n * 0.25);
    ctx.lineTo(n / 2 + Math.cos(a) * n * 0.47, n / 2 + Math.sin(a) * n * 0.47);
    ctx.stroke();
  }
  return new CanvasTexture(c);
}

function build(place: Placed) {
  const sides = place.sides ?? 8;
  const radius = place.size[0] / 2;
  const height = place.size[1];
  const rim = place.lift ?? 0;
  const top = rim + height;
  // The runner on the pole that the struts push up from.
  const runner = rim + 0.02;
  // Bars and pole grow with the canopy, from the sizes that suit 5 m.
  const k = radius / 2.5;

  const frame: BufferGeometry[] = [];
  const lights: BufferGeometry[] = [];
  // The ribs are slim and hang a little clear of the cloth.
  const under = 0.016 * k + 0.016;
  const apex = new Vector3(0, top - under, 0);
  const hub = new Vector3(0, runner, 0);
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    const tip = new Vector3(
      Math.cos(a) * radius,
      rim - under,
      Math.sin(a) * radius
    );
    const mid = apex.clone().lerp(tip, 0.46);
    frame.push(
      bar(apex, tip, 0.024 * k, 0.03 * k),
      bar(hub, mid, 0.022 * k, 0.03 * k)
    );
    // Strips of light under the outer half of each rib and under each strut.
    const drop = new Vector3(0, -0.02 * k, 0);
    lights.push(
      bar(
        apex.clone().lerp(tip, 0.5).add(drop),
        apex.clone().lerp(tip, 0.96).add(drop),
        0.016 * k,
        0.012
      ),
      bar(
        hub.clone().lerp(mid, 0.12).add(drop),
        hub.clone().lerp(mid, 0.94).add(drop),
        0.014 * k,
        0.012
      )
    );
  }
  const cyl = (r: number, y0: number, y1: number, seg = 12) =>
    new CylinderGeometry(r, r, y1 - y0, seg).translate(0, (y0 + y1) / 2, 0);
  frame.push(
    cyl(0.032 * k, 0, top + 0.06), // the pole
    cyl(0.048 * k, 0, 0.75), // its sleeve
    cyl(0.06 * k, runner - 0.06, runner + 0.05), // the runner
    cyl(0.05 * k, top - 0.08, top + 0.02), // the crown the ribs hang from
    cyl(0.5 * k, 0, 0.035, 32), // the base plate
    cyl(0.07 * k, 0.035, 0.12)
  );
  lights.push(cyl(0.085 * k, runner - 0.1, runner - 0.06, 20));

  return {
    canopy: canopyGeometry(sides, radius, height).translate(0, rim, 0),
    frame: merged(frame),
    lights: merged(lights),
    halo: haloTexture(),
    shine: shineTexture(sides),
    lamp: runner - 0.12,
  };
}

/** The parasol at its place. `light` is how bright its lamps are, 0 to 1. */
export function Parasol({ place, light }: { place: Placed; light: number }) {
  const parts = useMemo(() => build(place), [place]);
  useEffect(
    () => () => {
      parts.canopy.dispose();
      parts.frame.dispose();
      parts.lights.dispose();
      parts.halo.dispose();
      parts.shine.dispose();
    },
    [parts]
  );
  return (
    <group
      position={[place.x, baseHeight(place) - (place.lift ?? 0), place.z]}
      rotation-y={(-place.facing * Math.PI) / 180}
    >
      <mesh geometry={parts.canopy}>
        {/* The cloth lets a little of the lamps' light through. */}
        <meshStandardMaterial
          color={CANVAS}
          roughness={0.95}
          side={DoubleSide}
          emissive={GLOW}
          emissiveMap={parts.shine}
          emissiveIntensity={0.5 * light}
        />
      </mesh>
      <mesh geometry={parts.frame}>
        <meshStandardMaterial color={METAL} roughness={0.55} metalness={0.5} />
      </mesh>
      <mesh geometry={parts.lights}>
        <meshStandardMaterial
          color="#d6d1c6"
          emissive={GLOW}
          emissiveIntensity={3 * light}
          toneMapped={false}
        />
      </mesh>
      <sprite position={[0, parts.lamp, 0]} scale={1.8}>
        <spriteMaterial
          map={parts.halo}
          color={GLOW}
          transparent
          opacity={0.45 * light}
          depthWrite={false}
        />
      </sprite>
      {/* Mounted even when dark, so switching it does not rebuild shaders. */}
      <pointLight
        position={[0, parts.lamp, 0]}
        color={GLOW}
        intensity={22 * light}
        distance={18}
        decay={2}
      />
    </group>
  );
}
