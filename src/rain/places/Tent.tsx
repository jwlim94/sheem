import { useEffect, useMemo } from 'react';
import {
  AdditiveBlending,
  BufferGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  IcosahedronGeometry,
  ShaderMaterial,
  SRGBColorSpace,
  Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { ThreeEvent } from '@react-three/fiber';
import { skyUniforms } from '../atmosphere/skyState';
import { baseHeight, type Placed } from '../layout';
import { bar, CLOTH, GLOW, haloTexture, merged } from './parts';

// The tent, built in code (docs/rain-assets.md): a geodesic dome of flat
// triangular panels. The panels toward the sea and those overhead are clear
// and meet in faint seams, so the view is wide and the rain can be seen
// beading and running on them from inside; the rest are pale cloth with
// stitched seams, lit warm by strings of small lamps. The front stands open.
// Inside, a round deck with three beds side by side, straight on the boards. Its sizes come from
// the layout, so the seats and the rain fit.

const BED = '#d9d2c3';
const BLANKET = '#b9a78d';
const PILLOW = '#ece7dc';

/** Panels within this many degrees of straight ahead are clear. */
const CLEAR_SPAN = 72;
/** Panels higher than this part of the dome's height are clear too. */
const CLEAR_ABOVE = 0.8;

/**
 * The front stands open: the panels within this many degrees of straight
 * ahead, up to this part of the dome's height, are left out, with the seams
 * between them. The wind blows from behind the tent, so the opening is on
 * the sheltered side and the rain falls away from it.
 */
const DOOR_SPAN = 30;
const DOOR_BELOW = 0.8;

const DECK_HEIGHT = 0.1;

/** How bright the lamps are, for the glints on the wet panels. */
const lampLevel = { value: 1 };

/** The dome's panels, clear and cloth, and the edges between them. */
function domeGeometry(radius: number) {
  // An icosahedron split once has an edge all the way round its middle, so
  // half of it stands flat on the ground. Turn it to stand on a point, with
  // the pattern the same to the left and the right of the way in.
  const ball = new IcosahedronGeometry(radius, 1);
  const golden = (1 + Math.sqrt(5)) / 2;
  ball.rotateZ(Math.PI / 2 - Math.atan2(golden, 1));
  ball.rotateY(Math.PI / 2);
  const p = ball.getAttribute('position');

  const clear: number[] = [];
  const plane: number[] = [];
  const steep: number[] = [];
  const normal: number[] = [];
  const cloth: number[] = [];
  const clothUv: number[] = [];
  const edges = new Map<string, { a: Vector3; b: Vector3; seam: boolean }>();
  const key = (v: Vector3) =>
    `${v.x.toFixed(2)},${v.y.toFixed(2)},${v.z.toFixed(2)}`;

  for (let i = 0; i < p.count; i += 3) {
    const tri = [0, 1, 2].map((k) => {
      const v = new Vector3().fromBufferAttribute(p, i + k);
      if (Math.abs(v.y) < 1e-3) v.y = 0;
      return v;
    });
    const mid = tri[0].clone().add(tri[1]).add(tri[2]).divideScalar(3);
    if (mid.y < 1e-3) continue; // the half under the ground
    const turn = (Math.atan2(mid.x, -mid.z) * 180) / Math.PI;
    if (Math.abs(turn) < DOOR_SPAN && mid.y < DOOR_BELOW * radius) continue;
    const isClear = Math.abs(turn) < CLEAR_SPAN || mid.y > CLEAR_ABOVE * radius;
    for (let k = 0; k < 3; k++) {
      const a = tri[k];
      const b = tri[(k + 1) % 3];
      const [ka, kb] = [key(a), key(b)];
      const id = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      // An edge of a clear panel is a faint line; one between cloth panels
      // is a stitched seam.
      edges.set(id, { a, b, seam: isClear || !!edges.get(id)?.seam });
    }
    if (!isClear) {
      for (const v of tri) {
        cloth.push(v.x, v.y, v.z);
        // Round the dome from the back, and up it, for the map of the
        // light that comes through the cloth.
        clothUv.push(0.5 + Math.atan2(v.x, v.z) / (Math.PI * 2), v.y / radius);
      }
      continue;
    }
    // Across and down the panel, so drops can run down it.
    const n = tri[1]
      .clone()
      .sub(tri[0])
      .cross(tri[2].clone().sub(tri[0]))
      .normalize();
    if (n.dot(mid) < 0) n.negate();
    const down = new Vector3(0, -1, 0).addScaledVector(n, n.y).normalize();
    const across = n.clone().cross(down);
    for (const v of tri) {
      clear.push(v.x, v.y, v.z);
      plane.push(v.dot(across), v.dot(down));
      steep.push(Math.sqrt(1 - n.y * n.y));
      normal.push(n.x, n.y, n.z);
    }
  }
  ball.dispose();

  const panes = new BufferGeometry();
  panes.setAttribute('position', new Float32BufferAttribute(clear, 3));
  panes.setAttribute('normal', new Float32BufferAttribute(normal, 3));
  panes.setAttribute('aPlane', new Float32BufferAttribute(plane, 2));
  panes.setAttribute('aSteep', new Float32BufferAttribute(steep, 1));
  const panels = new BufferGeometry();
  panels.setAttribute('position', new Float32BufferAttribute(cloth, 3));
  panels.setAttribute('uv', new Float32BufferAttribute(clothUv, 2));
  panels.computeVertexNormals();
  const all = [...edges.values()];
  const frame = merged(
    all.filter((e) => !e.seam).map((e) => bar(e.a, e.b, 0.006, 0.006))
  );
  const seams = merged(
    all.filter((e) => e.seam).map((e) => bar(e.a, e.b, 0.005, 0.005))
  );

  // Strings of small lamps along the bars that run level round the dome,
  // hanging a little inside it and sagging between the joints: a thin cord,
  // the lamps on it, and where each lamp is, for its glow.
  const bulbs: BufferGeometry[] = [];
  const cords: BufferGeometry[] = [];
  const glows: number[] = [];
  const tints: number[] = [];
  let seed = 23;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const pale = new Color('#fff1d6');
  const amber = new Color('#ffc57e');
  for (const { a, b, seam } of all) {
    // Only where cloth meets cloth, behind the beds: strung across the clear
    // panels they hung in the middle of the view.
    if (seam) continue;
    const level = Math.abs(a.y - b.y) < 0.1 * radius;
    if (!level || Math.min(a.y, b.y) < 0.3 * radius) continue;
    const count = Math.round(a.distanceTo(b) / 0.28);
    // Hung by hand: each span sags a little differently.
    const sag = 0.06 + 0.07 * rnd();
    const hang = (t: number) => {
      const at = a.clone().lerp(b, t).multiplyScalar(0.975);
      at.y -= sag * 4 * t * (1 - t) + 0.03;
      return at;
    };
    for (let i = 0; i < count; i++) {
      const at = hang((i + 0.5) / count);
      // A small glass drop under a cap, each a slightly different warmth.
      const tint = pale.clone().lerp(amber, rnd());
      const drop = new IcosahedronGeometry(0.011, 1)
        .scale(1, 1.35, 1)
        .translate(at.x, at.y - 0.026, at.z);
      const n = drop.getAttribute('position').count;
      drop.setAttribute(
        'color',
        new Float32BufferAttribute(
          Array.from({ length: n }, () => [tint.r, tint.g, tint.b]).flat(),
          3
        )
      );
      bulbs.push(drop);
      cords.push(
        new CylinderGeometry(0.005, 0.006, 0.014, 6).translate(
          at.x,
          at.y - 0.007,
          at.z
        )
      );
      glows.push(at.x, at.y - 0.026, at.z);
      tints.push(tint.r, tint.g, tint.b);
    }
    for (let i = 0; i < count * 2; i++) {
      cords.push(
        bar(hang(i / (count * 2)), hang((i + 1) / (count * 2)), 0.0025, 0.0025)
      );
    }
  }
  const glow = new BufferGeometry();
  glow.setAttribute('position', new Float32BufferAttribute(glows, 3));
  glow.setAttribute('color', new Float32BufferAttribute(tints, 3));
  return {
    panes,
    panels,
    frame,
    seams,
    bulbs: merged(bulbs),
    cords: merged(cords),
    glow,
  };
}

/**
 * The clear panels: nearly nothing to see but the rain on them. Drops bead
 * where they land, grow and go; now and then one runs down, leaving a trail.
 */
function paneMaterial() {
  return new ShaderMaterial({
    uniforms: {
      uClock: skyUniforms.uClock,
      uRain: skyUniforms.uRain,
      uPhase: skyUniforms.uPhase,
      uLamp: lampLevel,
    },
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    vertexShader: /* glsl */ `
      attribute vec2 aPlane;
      attribute float aSteep;
      varying vec2 vPlane;
      varying float vSteep;
      varying vec3 vNormal;
      varying vec3 vToEye;
      void main() {
        vPlane = aPlane;
        vSteep = aSteep;
        vec4 w = modelMatrix * vec4(position, 1.0);
        vNormal = normalize(mat3(modelMatrix) * normal);
        vToEye = cameraPosition - w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uClock;
      uniform float uRain;
      uniform float uPhase;
      uniform float uLamp;
      varying vec2 vPlane;
      varying float vSteep;
      varying vec3 vNormal;
      varying vec3 vToEye;

      float hash(vec2 p) {
        vec3 q = fract(vec3(p.xyx) * 0.1031);
        q += dot(q, q.yzx + 33.33);
        return fract((q.x + q.y) * q.z);
      }

      // Beads in a grid of cells: x how much of a bead covers the spot,
      // y its glint, z how far down the bead the spot is (times x).
      vec3 beads(vec2 p, float cell, float seed) {
        vec2 id = floor(p / cell);
        vec2 f = fract(p / cell);
        float h = hash(id + seed);
        float life = fract(uClock * (0.02 + 0.05 * hash(id + seed + 5.1)) + h * 9.0);
        float there = step(hash(id + seed + 8.7), 0.06 + 0.4 * uRain);
        vec2 centre = 0.3 + 0.4 * vec2(hash(id + seed + 1.3), hash(id + seed + 2.7));
        float r = (0.07 + 0.25 * h * h) * smoothstep(0.0, 0.25, life) * (1.0 - smoothstep(0.9, 1.0, life));
        vec2 off = f - centre;
        // A little taller than wide, as a drop hanging on a slope is.
        off.y *= 0.8;
        float body = smoothstep(r, r * 0.6, length(off)) * there;
        float glint = smoothstep(r * 0.45, 0.0, length(off + vec2(0.3, 0.35) * r)) * body;
        return vec3(body, glint, body * clamp(0.5 + 0.5 * off.y / max(r, 1e-4), 0.0, 1.0));
      }

      // Drops running down in lanes, as for beads.
      vec3 runs(vec2 p, float lane, float seed) {
        float id = floor(p.x / lane);
        float h = hash(vec2(id, seed));
        float there = step(hash(vec2(id, seed + 3.3)), 0.12 + 0.45 * uRain);
        float x = (fract(p.x / lane) - 0.5) * lane + sin(p.y * 9.0 + h * 40.0) * 0.006;
        float reach = 1.6 + 1.4 * h;
        float speed = (0.12 + 0.3 * h) * (0.3 + vSteep);
        float s = fract((uClock * speed - p.y) / reach + h);
        float ahead = min(s, 1.0 - s) * reach;
        float head = smoothstep(0.016, 0.008, length(vec2(x, ahead * 0.7)));
        float trail = smoothstep(0.006, 0.002, abs(x)) * exp(-s * reach / 0.3) * 0.5;
        float body = max(head, trail);
        return vec3(body, head * 0.6, body * 0.6) * there;
      }

      void main() {
        vec3 view = normalize(vToEye);
        float facing = abs(dot(normalize(vNormal), view));
        float sheen = pow(1.0 - facing, 3.0);

        vec3 wet = beads(vPlane, 0.05, 0.0) + beads(vPlane + 3.7, 0.12, 17.0);
        wet += runs(vPlane, 0.11, 41.0);
        float water = clamp(wet.x, 0.0, 1.0);
        float low = clamp(wet.z / max(wet.x, 1e-3), 0.0, 1.0);

        float day = mix(1.0, 0.25, uPhase);
        vec3 sky = vec3(0.56, 0.64, 0.78) * day;
        vec3 lampLight = vec3(1.0, 0.85, 0.64) * uLamp;
        vec3 pane = sky * 0.35 + lampLight * 0.05;
        // A drop is a small lens: it shows what is behind it upside down,
        // the dark ground at its top and the bright sky at its bottom, with
        // a glint from the sky and from the lamps.
        vec3 drop = mix(sky * 0.12, sky * 1.25, smoothstep(0.25, 0.85, low));
        drop += (sky * 0.8 + lampLight * 0.7) * wet.y;
        vec3 col = mix(pane, drop, water);

        float alpha = 0.05 + 0.3 * sheen + water * 0.5;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.95));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

/**
 * How much of the lamps' light comes through the cloth, round the dome and
 * up it: a soft band at the height of each string of lamps, a brighter spot
 * for each lamp, and less toward the ground. It is what makes the cloth read
 * as thin and lit from inside rather than as a solid shell.
 */
function clothShineTexture() {
  const w = 1024;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  // The canvas's top row is the top of the dome.
  const fill = ctx.createLinearGradient(0, 0, 0, h);
  fill.addColorStop(0, '#9a9a9a');
  fill.addColorStop(0.5, '#8c8c8c');
  fill.addColorStop(1, '#5c5c5c');
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, w, h);
  // The strings hang at about these parts of the dome's height.
  for (const [height, lamps] of [[0.46, 66]]) {
    const y = (1 - height) * h;
    const band = ctx.createLinearGradient(0, y - 46, 0, y + 46);
    band.addColorStop(0, 'rgba(255,255,255,0)');
    band.addColorStop(0.5, 'rgba(255,255,255,0.38)');
    band.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = band;
    ctx.fillRect(0, y - 46, w, 92);
    for (let i = 0; i < lamps; i++) {
      const x = ((i + 0.5) / lamps) * w;
      const spot = ctx.createRadialGradient(x, y, 0, x, y, 13);
      spot.addColorStop(0, 'rgba(255,255,255,0.75)');
      spot.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = spot;
      ctx.fillRect(x - 13, y - 13, 26, 26);
    }
  }
  return new CanvasTexture(c);
}

/** Boards across the deck: narrow gaps, and a slightly different tone each. */
function boardsTexture() {
  const n = 512;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const ctx = c.getContext('2d')!;
  const boards = 40;
  let seed = 7;
  for (let i = 0; i < boards; i++) {
    seed = (seed * 16807) % 2147483647;
    const tone = 0.9 + 0.1 * (seed / 2147483647);
    const v = (k: number) => Math.round(k * tone);
    ctx.fillStyle = `rgb(${v(196)},${v(174)},${v(144)})`;
    ctx.fillRect(0, (i * n) / boards, n, n / boards);
    ctx.fillStyle = 'rgba(40,30,22,0.55)';
    ctx.fillRect(0, (i * n) / boards, n, 1.5);
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function build(place: Placed) {
  const radius = place.size[0] / 2;
  const top = DECK_HEIGHT;
  const dome = domeGeometry(radius);

  const deck = new CylinderGeometry(
    radius - 0.2,
    radius - 0.2,
    DECK_HEIGHT,
    40
  ).translate(0, DECK_HEIGHT / 2, 0);
  // A bed for each place, head to the back: mattress, blanket, and a big
  // pillow propped up to lean on.
  const beds: BufferGeometry[] = [];
  const blankets: BufferGeometry[] = [];
  const pillows: BufferGeometry[] = [];
  for (const seat of place.seats) {
    const [x, , z] = seat.eye;
    beds.push(
      new RoundedBoxGeometry(0.95, 0.18, 2.1, 4, 0.07).translate(
        x,
        top + 0.09,
        z - 0.35
      )
    );
    blankets.push(
      new RoundedBoxGeometry(1.03, 0.14, 1.25, 4, 0.06).translate(
        x,
        top + 0.14,
        z - 0.8
      )
    );
    pillows.push(
      new RoundedBoxGeometry(0.7, 0.22, 0.55, 5, 0.1)
        .rotateX(-0.6)
        .translate(x, top + 0.36, z + 0.42)
    );
  }

  return {
    ...dome,
    deck,
    beds: merged(beds),
    blankets: merged(blankets),
    pillows: merged(pillows),
    boards: boardsTexture(),
    shine: clothShineTexture(),
    halo: haloTexture(),
  };
}

/** The tent at its place. `light` is how bright its lamps are, 0 to 1. */
export function Tent({
  place,
  light,
  onPick,
}: {
  place: Placed;
  light: number;
  onPick: (place: Placed) => void;
}) {
  const parts = useMemo(() => build(place), [place]);
  const pane = useMemo(() => paneMaterial(), []);
  useEffect(() => {
    lampLevel.value = light;
  }, [light]);
  useEffect(
    () => () => {
      for (const part of Object.values(parts)) {
        if (part instanceof BufferGeometry) part.dispose();
      }
      parts.boards.dispose();
      parts.shine.dispose();
      parts.halo.dispose();
    },
    [parts]
  );
  useEffect(() => () => pane.dispose(), [pane]);
  return (
    <group
      position={[place.x, baseHeight(place), place.z]}
      rotation-y={(-place.facing * Math.PI) / 180}
      onClick={(e: ThreeEvent<MouseEvent>) => {
        // A drag to look around ends in a click too; ignore those.
        if (e.delta < 5) onPick(place);
      }}
    >
      <mesh geometry={parts.panels}>
        {/* The cloth lets a little of the lamps' light through. */}
        <meshStandardMaterial
          color={CLOTH}
          roughness={0.95}
          side={DoubleSide}
          emissive="#ffb463"
          emissiveMap={parts.shine}
          emissiveIntensity={1.1 * light}
        />
      </mesh>
      {/* After the rain, which is seen through the clear panels. */}
      <mesh geometry={parts.panes} material={pane} renderOrder={3} />
      {/* Where two cloth panels meet: a stitched seam, a shade darker. */}
      <mesh geometry={parts.frame}>
        <meshStandardMaterial color="#cdc6b7" roughness={0.95} />
      </mesh>
      {/* Where two clear panels meet: a faint line, not a bar. */}
      <mesh geometry={parts.seams} renderOrder={3}>
        <meshBasicMaterial
          color="#c9d2de"
          transparent
          opacity={0.13}
          depthWrite={false}
        />
      </mesh>
      {/* The cord is the colour of the cloth, so it reads as a fine line. */}
      <mesh geometry={parts.cords}>
        <meshStandardMaterial
          color="#c9bda3"
          roughness={0.9}
          emissive={GLOW}
          emissiveIntensity={0.12 * light}
        />
      </mesh>
      <mesh geometry={parts.bulbs}>
        <meshBasicMaterial
          vertexColors
          color={light > 0.02 ? '#ffffff' : '#77736c'}
          toneMapped={false}
        />
      </mesh>
      {/* A soft glow round each lamp. */}
      <points geometry={parts.glow} renderOrder={4}>
        <pointsMaterial
          map={parts.halo}
          vertexColors
          size={0.26}
          sizeAttenuation
          transparent
          opacity={0.5 * light}
          depthWrite={false}
          blending={AdditiveBlending}
        />
      </points>
      {/* The glow of the string of lamps, as one light behind the beds. */}
      <pointLight
        position={[0, place.size[1] * 0.5, place.size[0] * 0.2]}
        color={GLOW}
        intensity={13 * light}
        distance={12}
        decay={2}
      />
      <mesh geometry={parts.deck}>
        <meshStandardMaterial map={parts.boards} roughness={0.85} />
      </mesh>
      <mesh geometry={parts.beds}>
        <meshStandardMaterial color={BED} roughness={1} />
      </mesh>
      <mesh geometry={parts.blankets}>
        <meshStandardMaterial color={BLANKET} roughness={1} />
      </mesh>
      <mesh geometry={parts.pillows}>
        <meshStandardMaterial color={PILLOW} roughness={1} />
      </mesh>
    </group>
  );
}
