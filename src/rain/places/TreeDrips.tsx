import { useEffect, useMemo } from 'react';
import { BufferGeometry, Float32BufferAttribute, ShaderMaterial } from 'three';
import { skyUniforms } from '../atmosphere/skyState';
import { viewScale } from '../weather/view';
import { wetUniform } from '../weather/wet';
import { windUniform } from '../weather/wind';
import { SWAY_GLSL, type Sway } from './treeSway';

// Water gathers on wet leaves, runs to their tips and falls in big drops:
// under the tree the fine rain is kept off, and this is what comes down
// instead. Each drip belongs to one leaf on the underside of the crown. A
// bead swells at the tip of the leaf, lets go, falls and bursts on the
// ground; then the next one starts to gather. The bead is drawn the way the
// beads on the tent's clear panels are, as a small lens showing the sky.

/** How many leaves drip at the most. */
const DRIPS = 260;
/** The time kept at the end of each drip's round for falling and landing. */
const FALL = 1.6;

const VERTEX = /* glsl */ `
${SWAY_GLSL}
uniform float uRain;
uniform float uWet;
uniform float uScale;
attribute vec4 aDrip;
attribute vec3 aAlong;
attribute vec4 aFace;
varying float vAlpha;
varying float vShape;
varying float vAge;
varying vec3 vLook;
varying vec3 vRight;
varying vec3 vDown;

void main() {
  // aDrip: this drip's own number, its luck, the ground below it, and
  // whether this point is the drop (0) or its splash (1).
  float round = ${FALL.toFixed(1)} + 2.2 + 6.0 * aDrip.x;
  float into = fract(uClock / round + aDrip.x * 17.0) * round;
  float hangs = round - ${FALL.toFixed(1)};
  // The tip of the leaf: it sags when wet as the leaf does (ShadeTree.tsx),
  // and goes where the leaf's stem goes in the wind.
  float sag = uWet * (0.12 + 0.14 * aFace.w);
  vec3 tip = position + aAlong * cos(sag) - aFace.xyz * sin(sag) + treeSway(position);
  float fall = max(tip.y - aDrip.z, 0.0);
  float lands = sqrt(2.0 * fall / 9.8);
  vec3 at = tip + uTree;
  float size = 0.0;
  vAlpha = 1.0;
  vAge = 0.0;
  if (aDrip.w < 0.5) {
    if (into < hangs) {
      // Gathering: a bead that swells at the tip of the leaf.
      float grown = smoothstep(0.0, hangs, into);
      size = mix(0.014, 0.036, grown);
      at.y -= size * 0.4;
      vShape = 0.0;
      vAlpha = 0.5 + 0.5 * grown;
    } else {
      // Falling, faster and faster, and smeared by its speed.
      float t = into - hangs;
      at.y -= 0.5 * 9.8 * t * t;
      at.xz += uWind * t * 0.12;
      size = 0.035 + 0.016 * t * 9.8;
      vShape = 1.0;
      if (t > lands) size = 0.0;
    }
  } else {
    // The burst where it lands: a ring that widens and fades.
    float t = into - hangs - lands;
    vAge = t / 0.32;
    at.y = aDrip.z + uTree.y + 0.03;
    at.xz += uWind * lands * 0.12;
    size = mix(0.08, 0.3, vAge);
    vShape = 2.0;
    if (t < 0.0 || vAge > 1.0) size = 0.0;
  }
  // Fewer leaves drip in light rain; none when the tree is dry.
  if (aDrip.y > (0.25 + 0.75 * uRain) * uWet) size = 0.0;
  // For the bead's lens: which way the eye looks at it, and the camera's
  // right and down, which are the sprite's.
  vLook = normalize(at - cameraPosition);
  vRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vDown = -vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec4 mv = viewMatrix * vec4(at, 1.0);
  float dist = -mv.z;
  vAlpha *= smoothstep(22.0, 10.0, dist) * smoothstep(0.15, 0.6, dist);
  gl_PointSize = max(2.0, size * uScale / max(dist, 0.1));
  gl_Position = projectionMatrix * mv;
  if (size <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
uniform float uPhase;
varying float vAlpha;
varying float vShape;
varying float vAge;
varying vec3 vLook;
varying vec3 vRight;
varying vec3 vDown;

// The sky's colour that way, near enough for a drop a few pixels wide: the
// same two colours the sky is drawn from (skyState.ts), without its clouds
// and stars. The full sky here was too much for the graphics card: with it
// the whole page lost its drawing on a real one.
vec3 skyNear(vec3 dir) {
  vec3 zenith = mix(vec3(0.13, 0.22, 0.42), vec3(0.01, 0.017, 0.045), uPhase);
  vec3 horizon = mix(vec3(0.4, 0.38, 0.48), vec3(0.006, 0.024, 0.075), uPhase);
  return mix(horizon, zenith, smoothstep(0.0, 0.7, dir.y));
}

void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  vec3 col;
  float alpha;
  if (vShape < 0.5) {
    // A bead of water, drawn like the beads on the tent's clear panels
    // (Tent.tsx): the small lens it is. A little taller than wide, hanging.
    vec2 n = vec2(p.x * 1.12, p.y * 0.94 + 0.06);
    float cover = smoothstep(1.0, 0.82, length(n));
    float up = sqrt(max(1.0 - dot(n, n), 0.0));
    // Light through it is bent across its centre, so it shows what is
    // behind it upside down: the sky at its bottom, the ground at its top.
    vec3 dir = normalize(vLook - 0.8 * (n.x * vRight + n.y * vDown));
    vec3 sky = skyNear(vec3(dir.x, abs(dir.y), dir.z));
    vec3 low = skyNear(vec3(dir.x, 0.02, dir.z)) * 0.55;
    col = mix(low, sky, smoothstep(-0.45, 0.45, dir.y)) * 1.4;
    // Darker toward the rim, brighter along the bottom where it gathers.
    col *= 0.6 + 0.4 * up;
    col += sky * 0.7 * smoothstep(0.55, 1.0, n.y) * (1.0 - up);
    // The glint of the sky's own light.
    float glint = smoothstep(0.3, 0.0, length(n - vec2(-0.32, -0.42)));
    col += (sky * 1.6 + 0.01) * glint;
    alpha = cover * 0.85 * vAlpha;
  } else {
    // In the air or bursting it is too quick to see into: a pale mark the
    // colour of the sky it catches.
    vec3 sky = skyNear(vec3(0.0, 1.0, 0.0));
    col = sky * 1.5 + 0.02;
    float shape;
    if (vShape < 1.5) {
      // A falling drop: a thin upright streak.
      shape = smoothstep(0.14, 0.0, abs(p.x)) * smoothstep(1.0, 0.3, abs(p.y)) * 0.6;
    } else {
      // A flat ring on the ground, seen from the side.
      float r = length(vec2(p.x, p.y * 2.6));
      shape = smoothstep(0.25, 0.0, abs(r - 0.75)) * (1.0 - vAge) * 0.55;
    }
    alpha = shape * vAlpha;
  }
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

interface Props {
  /** Where each dripping leaf joins its twig, from the foot of the trunk. */
  stems: Float32Array;
  /** From there to the leaf's tip, as it hangs dry. */
  alongs: Float32Array;
  /** The same length toward the leaf's upper face, and how limp it is. */
  faces: Float32Array;
  /** The height of the ground under each, from the foot of the trunk. */
  floors: Float32Array;
  sway: Sway;
}

/** The big drops that fall from the leaves of a wet tree. */
export function TreeDrips({ stems, alongs, faces, floors, sway }: Props) {
  const made = useMemo(() => {
    const count = Math.min(DRIPS, floors.length);
    // Two points for each drip: the drop and its splash.
    const at = new Float32Array(count * 6);
    const along = new Float32Array(count * 6);
    const face = new Float32Array(count * 8);
    const drip = new Float32Array(count * 8);
    for (let i = 0; i < count; i++) {
      const own = Math.abs(Math.sin((i + 1) * 12.9898) * 43758.5453) % 1;
      const luck = Math.abs(Math.sin((i + 1) * 78.233) * 12345.678) % 1;
      for (let k = 0; k < 2; k++) {
        at.set(stems.subarray(i * 3, i * 3 + 3), (i * 2 + k) * 3);
        along.set(alongs.subarray(i * 3, i * 3 + 3), (i * 2 + k) * 3);
        face.set(faces.subarray(i * 4, i * 4 + 4), (i * 2 + k) * 4);
        drip.set([own, luck, floors[i], k], (i * 2 + k) * 4);
      }
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(at, 3));
    geometry.setAttribute('aAlong', new Float32BufferAttribute(along, 3));
    geometry.setAttribute('aFace', new Float32BufferAttribute(face, 4));
    geometry.setAttribute('aDrip', new Float32BufferAttribute(drip, 4));
    const material = new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        uClock: skyUniforms.uClock,
        uPhase: skyUniforms.uPhase,
        uRain: skyUniforms.uRain,
        uWind: windUniform,
        uWet: wetUniform,
        uScale: viewScale,
        uTree: sway.uTree,
        uCrown: sway.uCrown,
      },
      transparent: true,
      depthWrite: false,
    });
    return { geometry, material };
  }, [stems, alongs, faces, floors, sway]);
  useEffect(
    () => () => {
      made.geometry.dispose();
      made.material.dispose();
    },
    [made]
  );
  return (
    <points
      geometry={made.geometry}
      material={made.material}
      frustumCulled={false}
      // After the sea, like the rain, or the sea paints over it.
      renderOrder={2}
    />
  );
}
