import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import {
  AdditiveBlending,
  BufferGeometry,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  PerspectiveCamera,
  PlaneGeometry,
  ShaderMaterial,
} from 'three';
import { MAP_SIZE } from '../layout';
import { skyUniforms } from '../atmosphere/skyState';
import { fillLandingMap, landingMap, STOP_MAX, watchCanopy } from './cover';
import { viewScale } from './view';
import { stepWet } from './wet';
import { setWind, windUniform } from './wind';

// The rain itself, in three parts. Far rain is a veil: fine, faint lines too
// many to tell apart, drawn on a few shells of air around the camera. Near
// rain is single streaks falling through a box that travels with the camera.
// And where drops land there are small splashes. All of it is moved on the
// GPU; nothing here runs per drop on the CPU.

/** Streaks at full strength. Fewer are drawn for lighter rain. */
const STREAKS = 40000;
/** Splashes alive at any moment at full strength. */
const SPLASHES = 3200;

const MAP = MAP_SIZE.toFixed(1);
const TOP = STOP_MAX.toFixed(1);

const COMMON = /* glsl */ `
uniform float uClock;
uniform float uPhase;
uniform sampler2D uStop;
// The height at which rain stops over (x, z).
float stopAt(vec2 xz) {
  return texture2D(uStop, xz / ${MAP} + 0.5).r * ${TOP};
}
// Rain shows by the light it catches: less of it as night falls.
vec3 rainTint() {
  return mix(vec3(0.75, 0.8, 0.9), vec3(0.42, 0.55, 0.85), uPhase) * mix(1.0, 0.55, uPhase);
}
`;

const STREAK_VERTEX = /* glsl */ `
${COMMON}
uniform vec2 uWind;
attribute vec4 aSeed;
varying vec2 vUv;
varying float vAlpha;
// The box of air around the camera that the streaks fill.
const vec3 BOX = vec3(36.0, 24.0, 36.0);

void main() {
  float speed = 8.0 + 3.0 * aSeed.w;
  vec3 fall = vec3(uWind.x, -speed, uWind.y);
  // A drop that leaves the box on one side comes back in on the other, so
  // the same drops serve wherever the camera goes.
  vec3 p = aSeed.xyz * BOX + fall * uClock;
  vec3 head = cameraPosition + mod(p - cameraPosition, BOX) - BOX * 0.5;

  vec3 along = normalize(fall);
  vec3 toEye = cameraPosition - head;
  float dist = length(toEye);
  vec3 side = normalize(cross(along, toEye));
  // What a camera sees of a drop is the smear of its fall. Most are short
  // dashes of a hand's width or so; a few smear out to half a metre.
  float smear = fract(aSeed.w * 13.7);
  float len = speed * mix(0.007, 0.05, smear * smear * smear);
  // Never thinner than about a pixel, or far streaks would shimmer.
  float width = max(0.005, dist * 0.0009);
  vec3 at = head - along * len * (position.y + 0.5) + side * position.x * width;

  vUv = position.xy + 0.5;
  // Most drops catch almost no light; a few catch a little more.
  float catches = fract(aSeed.w * 7.13);
  vAlpha = smoothstep(1.2, 4.5, dist) * smoothstep(18.0, 9.0, dist) * clamp(0.008 / width, 0.3, 1.0)
    * (0.25 + 0.75 * catches * catches);
  gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0);
  // Under a roof, or already landed: not there.
  if (head.y < stopAt(head.xz)) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
`;

const STREAK_FRAGMENT = /* glsl */ `
${COMMON}
varying vec2 vUv;
varying float vAlpha;
void main() {
  float across = 1.0 - abs(vUv.x * 2.0 - 1.0);
  float along = smoothstep(0.0, 0.15, vUv.y) * smoothstep(1.0, 0.35, vUv.y);
  gl_FragColor = vec4(rainTint() * across * along * vAlpha * 0.13, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// The veil: shells of air around the camera, each drawn with fine falling
// lines. Each shell is cut into narrow columns round the compass; a column
// carries one soft line, broken into drops that fall at that column's speed.
const VEIL_VERTEX = /* glsl */ `
attribute vec2 aShell; // radius in metres, and 0..1 from the nearest shell to the farthest
varying vec3 vWorld;
varying vec2 vShell;
void main() {
  vShell = aShell;
  vWorld = cameraPosition + vec3(position.x * aShell.x, position.y, position.z * aShell.x);
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}
`;

const VEIL_FRAGMENT = /* glsl */ `
${COMMON}
uniform vec2 uWind;
uniform float uRain;
varying vec3 vWorld;
varying vec2 vShell;
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  // Under a roof, in the ground or in the sea: no rain.
  if (vWorld.y < stopAt(vWorld.xz)) discard;
  vec3 rel = vWorld - cameraPosition;
  float angle = atan(rel.z, rel.x);
  // The wind leans the lines over, seen side-on; not at all seen end-on.
  float sideways = dot(uWind, vec2(-sin(angle), cos(angle)));
  angle += rel.y * sideways / (9.5 * vShell.x);

  // Farther shells have finer columns.
  float columns = floor(mix(1300.0, 2800.0, vShell.y));
  float u = angle / 6.2831853 * columns;
  float column = floor(u) + vShell.y * 977.0;
  float h = hash12(vec2(column, 3.0));
  float line = smoothstep(0.34, 0.0, abs(fract(u) - 0.5));

  float speed = 8.0 + 3.0 * h;
  float gap = 0.7 + 1.5 * hash12(vec2(column, 9.0));
  float v = (vWorld.y + speed * uClock) / gap + h * 31.0;
  float drop = floor(v);
  float f = fract(v);
  // Heavier rain: more of the places a drop could be have one.
  float there = step(hash12(vec2(column, drop)), 0.12 + 0.7 * uRain);
  float catches = 0.3 + 0.7 * hash12(vec2(drop, column));
  // Drops are dashes of different lengths with air between them, not threads.
  float smear = hash12(vec2(drop + 5.0, column));
  float part = mix(0.1, 0.5, smear * smear);
  float body = smoothstep(0.0, 0.03, f) * smoothstep(part, part * 0.4, f);

  float fade = smoothstep(-12.0, -7.0, rel.y) * smoothstep(16.0, 8.0, rel.y);
  float far = mix(1.0, 0.55, vShell.y);
  gl_FragColor = vec4(rainTint() * line * body * there * catches * fade * far * 0.05, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** Radius of each shell of the veil, metres. */
const SHELLS = [5, 8, 12, 17, 24];

// Where a drop lands depends on what it lands on. On hard ground, boards and
// roofs it bursts: a flash at the foot, a stub of a jet a few centimetres high and a few
// droplets thrown outward. On the lawn the grass swallows it, leaving only a
// faint puff now and then. On the sea it leaves a ring instead (Sea.tsx).
const SPLASH_VERTEX = /* glsl */ `
${COMMON}
uniform float uScale;
attribute vec4 aSeed;
varying float vAlpha;
varying float vAge;
varying float vSeed;
varying float vLawn;
// The patch of ground around the camera where splashes are drawn.
const float AREA = 30.0;
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  // Each splash lives a third of a second or so, then happens somewhere else.
  float life = 0.28 + 0.2 * aSeed.z;
  float turn = uClock / life + aSeed.w * 7.0;
  float round = floor(turn);
  vAge = fract(turn);
  vSeed = hash12(aSeed.xy * 13.0 + round * 0.11);
  vec2 spot = vec2(hash12(aSeed.xy * 91.0 + round * 0.37), hash12(aSeed.yx * 57.0 + round * 0.73)) * AREA;
  vec2 xz = cameraPosition.xz + mod(spot - cameraPosition.xz, AREA) - AREA * 0.5;
  vec4 land = texture2D(uStop, xz / ${MAP} + 0.5);
  float ground = land.r * ${TOP};
  vLawn = step(0.5, land.g);
  float roof = step(0.5, land.b);

  // The sprite stands on the surface: its foot is where the drop landed.
  float size = mix(mix(0.2, 0.13, roof), 0.07, vLawn) * (0.75 + 0.5 * aSeed.z);
  vec3 at = vec3(xz.x, ground + size * 0.5, xz.y);
  float dist = distance(cameraPosition, at);

  // A drop that ends on leaves makes no splash to see.
  vAlpha = smoothstep(24.0, 13.0, dist) * smoothstep(0.3, 1.2, dist) * step(0.5, land.a);
  // Most drops on the lawn leave nothing to see.
  vAlpha *= mix(1.0, 0.5 * step(0.6, vSeed), vLawn);
  gl_PointSize = max(2.0, size * uScale / dist);
  gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0);
  // Not on the sea, and a splash on a roof is not seen from under it.
  if (ground < 0.03 || cameraPosition.y < ground) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
`;

const SPLASH_FRAGMENT = /* glsl */ `
${COMMON}
varying float vAlpha;
varying float vAge;
varying float vSeed;
varying float vLawn;
float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  return fract(p * (p + p));
}

void main() {
  // x: -1 to 1 across the sprite, y: 0 at its foot to 2 at its top, so that
  // one unit is the same length both ways.
  vec2 p = vec2(gl_PointCoord.x * 2.0 - 1.0, (1.0 - gl_PointCoord.y) * 2.0);
  float a = vAge;
  float shape;
  if (vLawn > 0.5) {
    vec2 q = p - vec2(0.0, 0.6);
    shape = exp(-dot(q, q) / 0.2) * (1.0 - a) * 0.6;
  } else {
    // The flash where the drop hits, spreading flat.
    float wide = 0.25 + 0.9 * a;
    float flash = exp(-p.x * p.x / (wide * wide)) * exp(-p.y * p.y / 0.012) * (1.0 - a) * (1.0 - a);
    // The jet: straight up, then falling back.
    float top = 0.45 * sin(min(a * 1.7, 1.0) * 3.14159);
    float jet = exp(-p.x * p.x / 0.008) * smoothstep(top + 0.06, top - 0.15, p.y) * (1.0 - a);
    // Droplets thrown outward, each on its own arc.
    float drops = 0.0;
    for (int i = 0; i < 4; i++) {
      float h = hash11(vSeed * 91.0 + float(i) * 7.3);
      float k = hash11(vSeed * 37.0 + float(i) * 3.1);
      vec2 at = vec2((h * 2.0 - 1.0) * 0.85 * a, 4.0 * (0.2 + 0.45 * k) * a * (1.0 - a));
      vec2 d = p - at;
      drops += exp(-dot(d, d) / 0.004);
    }
    shape = flash * 0.7 + jet * 0.55 + drops * (1.0 - a * a) * 0.55;
  }
  gl_FragColor = vec4(rainTint() * shape * vAlpha * 0.65, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// Values set from outside the shaders, kept out of React like the sky's.
const rainUniforms = {
  uWind: windUniform,
  /** Pixels per metre at a distance of one metre, to size the splashes. */
  uScale: viewScale,
};

/** A small seeded generator, so the rain is the same on every load. */
function seeds(count: number, seed: number) {
  const out = new Float32Array(count * 4);
  let a = seed;
  for (let i = 0; i < out.length; i++) {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    out[i] = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  return out;
}

interface Props {
  /** 0 = dry, 1 = a downpour. */
  amount: number;
  /** How hard the wind pushes the rain sideways, 0 to 1. */
  wind: number;
}

export function Rain({ amount, wind }: Props) {
  const made = useMemo(() => {
    const stop = landingMap();
    const shared = {
      uClock: skyUniforms.uClock,
      uPhase: skyUniforms.uPhase,
      uStop: { value: stop },
    };

    const quad = new PlaneGeometry(1, 1);
    const streakGeometry = new InstancedBufferGeometry();
    streakGeometry.index = quad.index;
    streakGeometry.setAttribute('position', quad.getAttribute('position'));
    streakGeometry.setAttribute(
      'aSeed',
      new InstancedBufferAttribute(seeds(STREAKS, 7), 4)
    );
    const streakMaterial = new ShaderMaterial({
      uniforms: { ...shared, uWind: rainUniforms.uWind },
      vertexShader: STREAK_VERTEX,
      fragmentShader: STREAK_FRAGMENT,
      // The quad turns to face the camera either way round.
      side: DoubleSide,
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });

    // An open tube from 12 m below the eye to 16 m above, one per shell.
    const tube = new CylinderGeometry(1, 1, 28, 96, 1, true);
    tube.translate(0, 2, 0);
    const veilGeometry = new InstancedBufferGeometry();
    veilGeometry.index = tube.index;
    veilGeometry.setAttribute('position', tube.getAttribute('position'));
    veilGeometry.setAttribute(
      'aShell',
      new InstancedBufferAttribute(
        new Float32Array(
          SHELLS.flatMap((r, i) => [r, i / (SHELLS.length - 1)])
        ),
        2
      )
    );
    veilGeometry.instanceCount = SHELLS.length;
    const veilMaterial = new ShaderMaterial({
      uniforms: {
        ...shared,
        uWind: rainUniforms.uWind,
        uRain: skyUniforms.uRain,
      },
      vertexShader: VEIL_VERTEX,
      fragmentShader: VEIL_FRAGMENT,
      side: DoubleSide,
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });

    const splashGeometry = new BufferGeometry();
    splashGeometry.setAttribute(
      'position',
      new Float32BufferAttribute(new Float32Array(SPLASHES * 3), 3)
    );
    splashGeometry.setAttribute(
      'aSeed',
      new Float32BufferAttribute(seeds(SPLASHES, 11), 4)
    );
    const splashMaterial = new ShaderMaterial({
      uniforms: { ...shared, uScale: rainUniforms.uScale },
      vertexShader: SPLASH_VERTEX,
      fragmentShader: SPLASH_FRAGMENT,
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });
    return {
      stop,
      quad,
      streakGeometry,
      streakMaterial,
      tube,
      veilGeometry,
      veilMaterial,
      splashGeometry,
      splashMaterial,
    };
  }, []);

  useEffect(
    () => () => {
      made.stop.dispose();
      made.quad.dispose();
      made.streakGeometry.dispose();
      made.streakMaterial.dispose();
      made.tube.dispose();
      made.veilGeometry.dispose();
      made.veilMaterial.dispose();
      made.splashGeometry.dispose();
      made.splashMaterial.dispose();
    },
    [made]
  );

  // Lighter rain is fewer drops, not fainter ones.
  useEffect(() => {
    made.splashGeometry.setDrawRange(0, Math.round(SPLASHES * amount));
  }, [made, amount]);

  useEffect(() => setWind(wind), [wind]);

  // The tree's leaves arrive after the map is first drawn, and can change.
  useEffect(() => watchCanopy(() => fillLandingMap(made.stop)), [made]);

  useFrame(({ camera, gl }, delta) => {
    stepWet(amount, delta);
    const fov = (camera as PerspectiveCamera).fov ?? 55;
    rainUniforms.uScale.value =
      gl.domElement.height / (2 * Math.tan((fov * Math.PI) / 360));
  });

  if (amount <= 0) return null;
  return (
    <>
      {/* Drawn after the sea, which would otherwise paint over the rain. */}
      <mesh
        geometry={made.veilGeometry}
        material={made.veilMaterial}
        frustumCulled={false}
        renderOrder={2}
      />
      <mesh
        material={made.streakMaterial}
        frustumCulled={false}
        renderOrder={2}
      >
        <primitive
          object={made.streakGeometry}
          attach="geometry"
          instanceCount={Math.round(STREAKS * amount)}
        />
      </mesh>
      <points
        geometry={made.splashGeometry}
        material={made.splashMaterial}
        frustumCulled={false}
        renderOrder={2}
      />
    </>
  );
}
