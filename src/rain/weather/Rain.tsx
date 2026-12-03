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
import { STOP_MAX, stopHeightMap } from './cover';
import { setWind, windUniform } from './wind';

// The rain itself, in three parts. Far rain is a veil: fine, faint lines too
// many to tell apart, drawn on a few shells of air around the camera. Near
// rain is single streaks falling through a box that travels with the camera.
// And where drops land there are small splashes. All of it is moved on the
// GPU; nothing here runs per drop on the CPU.

/** Streaks at full strength. Fewer are drawn for lighter rain. */
const STREAKS = 40000;
/** Splashes alive at any moment at full strength. */
const SPLASHES = 2600;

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

const SPLASH_VERTEX = /* glsl */ `
${COMMON}
uniform float uScale;
attribute vec4 aSeed;
varying float vAlpha;
// The patch of ground around the camera where splashes are drawn.
const float AREA = 30.0;
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  // Each splash lives a third of a second or so, then happens somewhere else.
  float life = 0.3 + 0.25 * aSeed.z;
  float turn = uClock / life + aSeed.w * 7.0;
  float round = floor(turn);
  float age = fract(turn);
  vec2 spot = vec2(hash12(aSeed.xy * 91.0 + round * 0.37), hash12(aSeed.yx * 57.0 + round * 0.73)) * AREA;
  vec2 xz = cameraPosition.xz + mod(spot - cameraPosition.xz, AREA) - AREA * 0.5;
  float ground = stopAt(xz);
  vec3 at = vec3(xz.x, ground + 0.03, xz.y);
  float dist = distance(cameraPosition, at);

  vAlpha = pow(1.0 - age, 1.5) * smoothstep(22.0, 12.0, dist) * smoothstep(0.3, 1.2, dist);
  gl_PointSize = max(1.5, (0.05 + 0.11 * age) * uScale / dist);
  gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0);
  // The sea shows its rain as rings instead (Sea.tsx).
  // And a splash on a roof is not seen from under it.
  if (ground < 0.03 || cameraPosition.y < ground) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
`;

const SPLASH_FRAGMENT = /* glsl */ `
${COMMON}
varying float vAlpha;
void main() {
  // A ring seen from the side: wide and flat.
  vec2 p = (gl_PointCoord - 0.5) * vec2(2.0, 4.5);
  float r = length(p);
  float shape = smoothstep(1.0, 0.6, r) * (0.6 + 0.4 * smoothstep(0.2, 0.7, r));
  gl_FragColor = vec4(rainTint() * shape * vAlpha * 0.4, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// Values set from outside the shaders, kept out of React like the sky's.
const rainUniforms = {
  uWind: windUniform,
  /** Pixels per metre at a distance of one metre, to size the splashes. */
  uScale: { value: 1 },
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
    const stop = stopHeightMap();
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

  useFrame(({ camera, gl }) => {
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
