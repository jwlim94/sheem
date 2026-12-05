import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import {
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  Uint32BufferAttribute,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { useGLTF, useTexture } from '@react-three/drei';
import { useControls } from 'leva';
import { skyUniforms } from '../atmosphere/skyState';
import { setCanopy } from '../weather/cover';
import { wetUniform } from '../weather/wet';
import { windUniform } from '../weather/wind';
import { groundHeight } from '../layout';
import { TreeDrips } from './TreeDrips';
import { SWAY_GLSL, swaying, type Sway } from './treeSway';

// The shade tree (docs/rain-assets.md): a big tree to sit under and
// listen to the rain. Its trunk and boughs are a model made in Meshy; its
// leaves are hung here, one card each, in sprigs round the ends of the
// boughs, so that each leaf knows where it hangs and can later be moved by
// the wind and the rain on its own.

// ?drips=0 opens the world without the drops that fall from the leaves, to
// tell whether a fault in drawing comes from them.
const NO_DRIPS = new URLSearchParams(location.search).get('drips') === '0';

const LEAF_URL = '/textures/rain/zelkova-leaf.png';

/**
 * The trunks being compared, side by side. `scale` is the tree's size
 * against the file's, `fork` where the trunk forks as a part of the wood's
 * height, `stout` how much thicker the trunk is made below the fork,
 * `twigs` whether the file brings its own twigs for the leaves to grow on,
 * `light` how much lighter its bark is made.
 */
const SHAPES = {
  // The first: a squat, gnarled old trunk, about 10 m across. Not standing
  // now; kept to go back to.
  old: {
    url: '/models/rain/shade-tree.glb',
    scale: new Vector3(5, 6.4, 5),
    fork: 0.36,
    stout: 1,
    twigs: false,
    light: 1,
  },
  // The second: a tall slim trunk under a wide flat fan of boughs. The file
  // is half as deep as it is wide, so it is stretched in depth to be round.
  umbrella: {
    url: '/models/rain/shade-tree-umbrella.glb',
    scale: new Vector3(5.4, 4.6, 8.2),
    fork: 0.42,
    stout: 1.5,
    twigs: false,
    light: 1,
  },
  // The third: a tall trunk whose boughs fork again and again, deeper from
  // front to back than the second. Not standing now; kept to go back to.
  veins: {
    url: '/models/rain/shade-tree-veins.glb',
    scale: new Vector3(6.3, 3.4, 8),
    fork: 0.48,
    stout: 1.15,
    twigs: false,
    light: 1,
  },
  // The fourth, and the one that stands: a straight trunk with a leader up its middle and a round
  // crown of fine twigs, standing in a ring of soil. The file's twigs came
  // as loose shards; they were joined up when it was packed
  // (docs/rain-assets.md). Its leaves grow straight from its own twigs.
  dome: {
    url: '/models/rain/shade-tree-dome.glb',
    scale: new Vector3(5, 4.5, 5),
    fork: 0.3,
    stout: 1,
    twigs: true,
    light: 1,
  },
};
export type TreeShape = keyof typeof SHAPES;
type Shape = (typeof SHAPES)[TreeShape];

// A twig is brown where it leaves the wood and green where its leaves
// grow, like the stalks of the leaves themselves.
const TWIG_BROWN = new Color('#5b4a3d');
const TWIG_OLIVE = new Color('#59683a');
const TWIG_GREEN = new Color('#6f9440');
/** How far the foot of the trunk is sunk into the ground, metres. */
const SUNK = 0.12;
const LEAVES_PER_SPRIG = 6;
/** How much a sprig sags toward its end, as a part of its length. */
const SPRIG_DROOP = 0.45;
/** The size of the cells the wood is cut into to clothe every bough, metres. */
const CELL = 0.7;
/** How many sprigs grow on each twig. */
const SPRIGS_PER_TWIG = 5;
/** The share of the chance twigs that grow up into the heart of the crown. */
const HEART = 0.38;
/** How wide the leaf is against its length, as in its picture. */
const LEAF_WIDTH = 0.56;
/** How long the leaf's own stalk is against the blade's length. */
const LEAF_STALK = 0.2;

/**
 * A leaf: its stalk starts at the origin, its tip is up +y, its upper face
 * +z, and its blade is folded along its rib.
 */
function leafGeometry() {
  const blade = new PlaneGeometry(LEAF_WIDTH, 1, 2, 1).translate(
    0,
    0.5 + LEAF_STALK,
    0
  );
  const at = blade.getAttribute('position');
  const uv = blade.getAttribute('uv');
  for (let i = 0; i < at.count; i++) {
    at.setZ(i, (Math.abs(at.getX(i)) / (LEAF_WIDTH / 2)) * 0.07);
    uv.setX(i, 0.5 + at.getX(i));
  }
  blade.computeVertexNormals();
  // The leaf's own stalk: a thin round stem from the twig (the origin) to
  // the foot of the blade, bowed a little, running on into the rib. It is
  // the colour of the stem in the leaf's picture. Without it a leaf looks
  // stuck on to its twig; with it, it grows out of it.
  // Three sides and three rings: it is a few millimetres thick, and there
  // are twenty thousand of them.
  const rings = 3;
  const sides = 3;
  const place: number[] = [];
  const normal: number[] = [];
  const where: number[] = [];
  const index: number[] = [];
  for (let i = 0; i < rings; i++) {
    const t = i / (rings - 1);
    // A little past the foot of the blade, so the two overlap.
    const y = t * LEAF_STALK * 1.25;
    const bow = Math.sin(t * Math.PI) * LEAF_STALK * 0.14;
    const r = 0.016 - 0.007 * t;
    for (let j = 0; j < sides; j++) {
      const a = (j / sides) * Math.PI * 2;
      place.push(Math.cos(a) * r, y, bow + Math.sin(a) * r);
      normal.push(Math.cos(a), 0, Math.sin(a));
      where.push(0.5, 0.03);
      if (i === 0) continue;
      const a0 = (i - 1) * sides + j;
      const a1 = (i - 1) * sides + ((j + 1) % sides);
      index.push(a0, a0 + sides, a1, a1, a0 + sides, a1 + sides);
    }
  }
  const stalk = new BufferGeometry();
  stalk.setAttribute('position', new Float32BufferAttribute(place, 3));
  stalk.setAttribute('normal', new Float32BufferAttribute(normal, 3));
  stalk.setAttribute('uv', new Float32BufferAttribute(where, 2));
  stalk.setIndex(index);
  const g = mergeGeometries([blade, stalk])!;
  blade.dispose();
  stalk.dispose();
  return g;
}

/** Where every leaf hangs: its place, its turn, its shade and which way is out. */
function hangLeaves(
  wood: BufferGeometry,
  shape: Shape,
  sprigs: number,
  size: number
) {
  const TREE_SCALE = shape.scale;
  const FORK = shape.fork;
  let seed = 20261205;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const around = (v: Vector3) => {
    const z = rnd() * 2 - 1;
    const a = rnd() * Math.PI * 2;
    const r = Math.sqrt(1 - z * z);
    return v.set(Math.cos(a) * r, z, Math.sin(a) * r);
  };

  const at = wood.getAttribute('position');
  wood.computeBoundingBox();
  const box = wood.boundingBox!;
  const base = box.min.y;
  const height = (box.max.y - base) * TREE_SCALE.y;
  const fork = height * FORK;
  const reach =
    Math.max(box.max.x, -box.min.x, box.max.z, -box.min.z) * TREE_SCALE.x;
  // The middle of the crown, a little above the fork.
  const middle = new Vector3(0, fork + height * 0.12, 0);

  // Sprigs grow from the wood above the fork, more of them high up and far
  // out, but the middle of the crown is not left bare.
  const spots: number[] = [];
  const odds: number[] = [];
  let total = 0;
  const p = new Vector3();
  // Every stretch of bough bears leaves: the wood is cut into cells, and
  // each cell with wood in it is given its own sprigs before the rest are
  // spread by chance. Thin boughs have few corners, so the middles of the
  // wood's faces count as wood too.
  const cells = new Map<string, number[]>();
  const index = wood.getIndex();
  const faces = index ? index.count / 3 : 0;
  const q = new Vector3();
  for (let i = 0; i < at.count + faces; i++) {
    if (i < at.count) p.fromBufferAttribute(at, i);
    else {
      const f = (i - at.count) * 3;
      p.fromBufferAttribute(at, index!.getX(f))
        .add(q.fromBufferAttribute(at, index!.getX(f + 1)))
        .add(q.fromBufferAttribute(at, index!.getX(f + 2)))
        .divideScalar(3);
    }
    p.multiply(TREE_SCALE);
    p.y -= base * TREE_SCALE.y;
    if (p.y < fork + 0.5) continue;
    const up = (p.y - fork) / (height - fork);
    const out = Math.hypot(p.x, p.z) / reach;
    total += 0.06 + Math.sqrt(up) * (0.4 + 0.6 * out);
    odds.push(total);
    // Boughs near the trunk stay bare, as on a real tree.
    if (out > 0.22 || up > 0.45) {
      const key = `${Math.floor(p.x / CELL)},${Math.floor(p.y / CELL)},${Math.floor(p.z / CELL)}`;
      const cell = cells.get(key);
      if (cell) cell.push(spots.length);
      else cells.set(key, [spots.length]);
    }
    spots.push(p.x, p.y, p.z);
  }
  const sure = [...cells.values()];

  const count = sprigs * LEAVES_PER_SPRIG;
  const matrices = new Float32Array(count * 16);
  const colors = new Float32Array(count * 3);
  const outs = new Float32Array(count * 3);
  const UP = new Vector3(0, 1, 0);
  const twig = new Vector3();
  const side = new Vector3();
  const jitter = new Vector3();
  const start = new Vector3();
  const place = new Vector3();
  const along = new Vector3();
  const face = new Vector3();
  const across = new Vector3();
  const out = new Vector3();
  const m = new Matrix4();
  const tint = new Color();
  let crown = 0;
  let k = 0;
  // Nothing hangs in the air. Twigs grow from the wood, sprigs grow from
  // the twigs, and every leaf sits on its sprig; twigs and sprigs are drawn.
  const tubes = {
    at: [] as number[],
    normal: [] as number[],
    color: [] as number[],
    index: [] as number[],
  };
  const tangent = new Vector3();
  const u = new Vector3();
  const v = new Vector3();
  const ring = new Vector3();
  const EAST = new Vector3(1, 0, 0);
  const hue = new Color();
  /**
   * A three-sided tube through the points, `from` thick at its start, and
   * coloured from `foot` there to `tip` at its end.
   */
  const tube = (
    points: Vector3[],
    from: number,
    to: number,
    foot: Color,
    tip: Color
  ) => {
    const first = tubes.at.length / 3;
    for (let i = 0; i < points.length; i++) {
      tangent
        .copy(points[Math.min(i + 1, points.length - 1)])
        .sub(points[Math.max(i - 1, 0)])
        .normalize();
      u.crossVectors(tangent, Math.abs(tangent.y) < 0.9 ? UP : EAST);
      u.normalize();
      v.crossVectors(tangent, u);
      const r = from + ((to - from) * i) / (points.length - 1);
      hue.copy(foot).lerp(tip, i / (points.length - 1));
      for (let j = 0; j < 3; j++) {
        const a = (j / 3) * Math.PI * 2;
        ring
          .copy(u)
          .multiplyScalar(Math.cos(a))
          .addScaledVector(v, Math.sin(a));
        tubes.normal.push(ring.x, ring.y, ring.z);
        tubes.color.push(hue.r, hue.g, hue.b);
        ring.multiplyScalar(r).add(points[i]);
        tubes.at.push(ring.x, ring.y, ring.z);
      }
      if (i === 0) continue;
      for (let j = 0; j < 3; j++) {
        const a0 = first + (i - 1) * 3 + j;
        const a1 = first + (i - 1) * 3 + ((j + 1) % 3);
        tubes.index.push(a0, a1, a0 + 3, a1, a1 + 3, a0 + 3);
      }
    }
  };

  // The twigs: one from every cell of wood first, so that no bough is left
  // bare, then the rest by chance, likelier high up and far out. Half of
  // them lean round the trunk, into the gaps between the boughs.
  // A trunk that brings its own twigs needs none: each sprig then grows
  // straight from the wood, from a "twig" of no length.
  const direct = shape.twigs;
  const twigs = direct
    ? sprigs
    : Math.max(1, Math.ceil(sprigs / SPRIGS_PER_TWIG));
  const sureTwigs = direct ? 0 : Math.min(Math.floor(twigs * 0.5), sure.length);
  const roots = new Float32Array(twigs * 3);
  const leans = new Float32Array(twigs * 3);
  const lengths = new Float32Array(twigs);
  const path = [0, 1, 2, 3, 4].map(() => new Vector3());
  /** The point `t` of the way along twig `b`, which droops toward its end. */
  const onTwig = (b: number, t: number, to: Vector3) =>
    to
      .fromArray(roots, b * 3)
      .addScaledVector(twig.fromArray(leans, b * 3), lengths[b] * t)
      .addScaledVector(UP, -0.22 * lengths[b] * t * t);
  for (let b = 0; b < twigs; b++) {
    // The trunk forks into a V with no bough up its middle, which leaves
    // the heart of the crown empty. Some of the twigs are long shoots that
    // grow from the inner boughs up into that gap.
    const inward = !direct && b >= sureTwigs && rnd() < HEART;
    if (b < sureTwigs) {
      const cell = sure[b];
      p.fromArray(spots, cell[Math.floor(rnd() * cell.length)]);
    } else {
      // Those for the heart of the crown start from wood near the trunk.
      for (let tries = 0; tries < 30; tries++) {
        const pick = rnd() * total;
        let lo = 0;
        let hi = odds.length - 1;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (odds[mid] < pick) lo = mid + 1;
          else hi = mid;
        }
        p.fromArray(spots, lo * 3);
        if (!inward || Math.hypot(p.x, p.z) < reach * 0.45) break;
      }
    }
    out.copy(p).sub(middle).normalize();
    side.crossVectors(UP, out).normalize();
    start
      .copy(out)
      .multiplyScalar(0.7)
      .addScaledVector(side, rnd() < 0.5 ? (rnd() * 2 - 1) * 1.1 : 0)
      .addScaledVector(around(jitter), 0.45)
      .addScaledVector(UP, 0.3)
      .normalize();
    lengths[b] = b < sureTwigs ? 0.4 + rnd() * 0.9 : 0.6 + rnd() * 1.6;
    if (inward) {
      // Toward a point over the trunk, in the upper half of the crown.
      const a = rnd() * Math.PI * 2;
      const r = Math.sqrt(rnd()) * reach * 0.34;
      start
        .set(
          Math.cos(a) * r,
          fork + (height - fork) * (0.7 + rnd() * 0.45),
          Math.sin(a) * r
        )
        .sub(p);
      lengths[b] = Math.min(3.4, start.length() * (0.7 + rnd() * 0.4));
      // It droops on the way, so it sets off a little higher.
      start.normalize().addScaledVector(UP, 0.22).normalize();
    }
    p.toArray(roots, b * 3);
    start.toArray(leans, b * 3);
    if (direct) {
      lengths[b] = 0;
      continue;
    }
    for (let i = 0; i < path.length; i++)
      onTwig(b, i / (path.length - 1), path[i]);
    tube(path, 0.01 + 0.011 * lengths[b], 0.006, TWIG_BROWN, TWIG_OLIVE);
  }

  const stalk = [new Vector3(), new Vector3(), new Vector3()];
  for (let s = 0; s < sprigs; s++) {
    // Each twig ends in a sprig; the others grow along it.
    const b = s % twigs;
    const t = s < twigs ? 1 : 0.15 + 0.8 * Math.sqrt(rnd());
    onTwig(b, t, start);
    // The way the twig runs here.
    twig
      .fromArray(leans, b * 3)
      .addScaledVector(UP, -0.44 * t)
      .normalize();
    out.copy(start).sub(middle).normalize();
    // The sprig leaves the twig forward and outward, each its own way.
    twig
      .multiplyScalar(s < twigs ? 1 : 0.5)
      .addScaledVector(out, 0.3)
      .addScaledVector(around(jitter), s < twigs ? 0.3 : 0.75)
      // Level or a little down: a sprig heavy with leaves does not stand up.
      .addScaledVector(UP, -0.05)
      .normalize();
    side.crossVectors(twig, UP).normalize();

    const length = size * (direct ? 2.4 : 3.4) * (0.7 + rnd() * 0.6);
    // How near the top of the crown this sprig is, 0 at its sides and
    // below, 1 at its crest. Leaves up there lie flatter; those round the
    // sides and underneath hang.
    const crest = Math.min(
      1,
      Math.max(0, out.copy(start).sub(middle).normalize().y * 1.3)
    );
    const sag = SPRIG_DROOP * (1 - 0.5 * crest);
    for (let i = 0; i < stalk.length; i++) {
      const t = i / (stalk.length - 1);
      stalk[i]
        .copy(start)
        .addScaledVector(twig, length * t)
        .addScaledVector(UP, -sag * length * t * t);
    }
    tube(stalk, 0.006, 0.003, TWIG_OLIVE, TWIG_GREEN);
    for (let i = 0; i < LEAVES_PER_SPRIG; i++, k++) {
      const t = (i + 0.7) / LEAVES_PER_SPRIG;
      place
        .copy(start)
        .addScaledVector(twig, length * t)
        .addScaledVector(UP, -sag * length * t * t);
      // Leaves alternate to either side of the twig; the last one ends it.
      const turn = i === LEAVES_PER_SPRIG - 1 ? 0 : i % 2 ? 0.85 : -0.85;
      // Every leaf hangs: out from the twig a little, and down by its own
      // weight. None points up. How far each hangs is its own: most slant
      // down, one in seven hangs nearly straight.
      const limp = rnd() < 0.14 ? 1.7 : 0.55 + rnd() * 0.9;
      along
        .copy(twig)
        .multiplyScalar(0.45 + 0.45 * crest)
        .addScaledVector(side, turn * (0.7 + 0.2 * crest))
        .addScaledVector(UP, -(0.85 - 0.6 * crest) * limp)
        .addScaledVector(around(jitter), 0.18)
        .normalize();
      if (along.y > -0.08) along.setY(-0.08).normalize();
      // Upper faces turn to the sky, each a little its own way.
      face.copy(UP).addScaledVector(around(jitter), 0.5);
      across.crossVectors(along, face).normalize();
      face.crossVectors(across, along).normalize();
      const scale = size * (0.75 + rnd() * 0.5);
      m.makeBasis(across, along, face).scale(jitter.setScalar(scale));
      m.setPosition(place);
      m.toArray(matrices, k * 16);
      crown = Math.max(crown, place.distanceTo(middle));
      out.copy(place).sub(middle).normalize().addScaledVector(UP, 0.35);
      out.normalize().toArray(outs, k * 3);
      // Kept for the shade below: how far out this leaf hangs.
      colors[k * 3] = place.distanceTo(middle);
      colors[k * 3 + 1] = rnd();
      colors[k * 3 + 2] = rnd();
    }
  }
  // Per leaf, for the wind and the rain: where it is in its own trembling,
  // how fast it trembles, how open it is to the rain, and a number of its
  // own to draw its luck from.
  const paces = new Float32Array(count * 4);
  for (let i = 0; i < paces.length; i++)
    paces[i] = Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 1;
  // Dark inside the crown, bright at its skin, and no two leaves alike.
  for (let i = 0; i < count; i++) {
    const depth = colors[i * 3] / crown;
    const t = Math.min(1, Math.max(0, (depth - 0.45) / 0.5));
    // Rain reaches the skin of the crown, and its top most of all; a leaf
    // deep inside or on the underside is sheltered by those above it.
    const skin = t * t * (3 - 2 * t);
    const sky = Math.min(1, Math.max(0, outs[i * 3 + 1] * 0.8 + 0.45));
    paces[i * 4 + 2] = 0.08 + 0.92 * skin * sky;
    const shade =
      (0.7 + 0.3 * t * t * (3 - 2 * t)) * (0.86 + colors[i * 3 + 1] * 0.28);
    const warm = colors[i * 3 + 2] - 0.5;
    tint.setRGB(shade * (1 + warm * 0.2), shade, shade * (1 - warm * 0.25));
    tint.toArray(colors, i * 3);
  }
  return {
    count,
    matrices,
    colors,
    outs,
    paces,
    tubes,
    rest: -base * TREE_SCALE.y,
  };
}

function leafMaterial(map: MeshStandardMaterial['map'], sway: Sway) {
  const material = new MeshStandardMaterial({
    map,
    alphaTest: 0.4,
    side: DoubleSide,
    roughness: 0.7,
    metalness: 0,
  });
  // The picture of the leaf is a deep green; the evening needs it lighter.
  material.color.setRGB(2.5, 2.5, 1.95);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDir = skyUniforms.uSunDir;
    shader.uniforms.uPhase = skyUniforms.uPhase;
    shader.uniforms.uClock = skyUniforms.uClock;
    shader.uniforms.uRain = skyUniforms.uRain;
    shader.uniforms.uWind = windUniform;
    shader.uniforms.uTree = sway.uTree;
    shader.uniforms.uCrown = sway.uCrown;
    shader.vertexShader = `attribute vec3 aOut;
attribute vec4 aLeaf;
uniform float uRain;
uniform float uWet;
varying vec3 vToEye;
varying vec3 vLeafNormal;
${SWAY_GLSL}
// How long a spell of rain is for one leaf, seconds.
const float TAP_SPELL = 1.5;
// A leaf turned on its stem: twisted about its rib, then flapped.
vec3 turnLeaf(vec3 v, vec2 t) {
  float c = cos(t.x), s = sin(t.x);
  v = vec3(c * v.x + s * v.z, v.y, c * v.z - s * v.x);
  c = cos(t.y); s = sin(t.y);
  return vec3(v.x, c * v.y - s * v.z, s * v.y + c * v.z);
}
${shader.vertexShader}`
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
        // Where this leaf's stem is, from the foot of the trunk.
        vec3 stem = (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz - uTree;
        // Each leaf trembles at its own pace, harder as a gust passes, and
        // less when it is heavy with water. It dips more than it lifts.
        float tremble = (0.04 + 0.6 * windNow() * (0.35 + 0.65 * gustAt(stem))) * mix(1.0, 0.45, uWet);
        vec2 turn = tremble * vec2(
          sin(uClock * (3.5 + 3.0 * aLeaf.y) + aLeaf.x * 6.283),
          0.6 * (sin(uClock * (2.2 + 2.0 * aLeaf.y) + aLeaf.x * 17.0) - 0.6));
        // Water weighs a wet leaf down, some more than others.
        turn.y -= uWet * (0.12 + 0.14 * aLeaf.y);
        // Rain taps the leaf. Time runs in spells; in each, the leaf is hit
        // or not by its luck, likelier in hard rain and out in the open. A
        // hit is a small nod: the tip is pressed down a little and comes
        // back slowly, without swinging up past where it hung.
        float spell = uClock / TAP_SPELL + aLeaf.w;
        float lot = fract(sin(dot(vec2(aLeaf.w * 91.7 + aLeaf.x, mod(floor(spell), 4096.0)), vec2(12.9898, 78.233))) * 43758.5453);
        float chance = uRain * aLeaf.z * 0.75;
        float since = (fract(spell) - fract(lot * 37.0) * 0.45) * TAP_SPELL;
        if (lot < chance && since > 0.0) {
          float nod = (0.09 + 0.1 * fract(lot * 91.0)) * (exp(-4.5 * since) - exp(-30.0 * since));
          turn.y -= nod;
          turn.x += nod * 0.3 * sin(9.0 * since) * (fract(lot * 53.0) - 0.5) * 2.0;
        }
        objectNormal = turnLeaf(objectNormal, turn);`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        transformed = turnLeaf(transformed, turn);`
      )
      .replace(
        '#include <defaultnormal_vertex>',
        `#include <defaultnormal_vertex>
        // The leaf's own facing, kept for what its wet surface mirrors.
        vLeafNormal = transformedNormal;
        // Light the crown as one round mass, not as thousands of flat cards.
        transformedNormal = normalize(mix(transformedNormal, normalMatrix * aOut, 0.7));`
      )
      .replace(
        '#include <project_vertex>',
        `vec4 swayAt = modelMatrix * (instanceMatrix * vec4(transformed, 1.0));
        // The whole leaf goes where its stem goes.
        swayAt.xyz += treeSway(stem);
        vec4 mvPosition = viewMatrix * swayAt;
        gl_Position = projectionMatrix * mvPosition;
        vToEye = cameraPosition - swayAt.xyz;`
      );
    shader.uniforms.uWet = wetUniform;
    shader.fragmentShader = `uniform vec3 uSunDir;
uniform float uPhase;
uniform float uWet;
varying vec3 vToEye;
varying vec3 vLeafNormal;
${shader.fragmentShader}`
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // The underside of a leaf is duller.
        if (!gl_FrontFacing) diffuseColor.rgb *= 0.86;
        // A wet leaf is a deeper green.
        diffuseColor.rgb *= mix(vec3(1.0), vec3(0.74, 0.82, 0.76), uWet);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        // And glossy: the film of water on it is smooth.
        roughnessFactor = mix(roughnessFactor, 0.3, uWet);`
      )
      .replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
        #ifdef DOUBLE_SIDED
          // Both faces take the crown's light alike.
          normal *= faceDirection;
        #endif`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        // Leaves are thin: looking toward the low sun, its light comes through.
        float through = pow(max(dot(-normalize(vToEye), uSunDir), 0.0), 3.0);
        totalEmissiveRadiance += diffuseColor.rgb * vec3(1.3, 1.05, 0.55) *
          through * 0.6 * (1.0 - smoothstep(0.35, 0.85, uPhase));
        // Wet leaves mirror the sky, most where they are seen edge-on and
        // where they face up; this is what still reads after dark.
        vec3 skyUp = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
        float grazing = pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 3.0);
        vec3 skyTint = mix(vec3(0.42, 0.5, 0.75), vec3(0.05, 0.085, 0.2), uPhase);
        totalEmissiveRadiance += skyTint * uWet * (0.012 + 0.14 * grazing) *
          (0.35 + 0.65 * max(dot(normal, skyUp), 0.0));
        // And each leaf by its own facing: where a wet leaf throws the
        // eye's line up to the sky it shines, so leaves all over the crown
        // catch the light, each when it is turned just so, and flicker as
        // they move.
        vec3 own = normalize(vLeafNormal) * faceDirection;
        vec3 seen = normalize(vViewPosition);
        float thrown = max(dot(reflect(-seen, own), skyUp), 0.0);
        float edgeOn = 1.0 - abs(dot(own, seen));
        vec3 glow = mix(vec3(0.5, 0.56, 0.78), vec3(0.1, 0.15, 0.32), uPhase);
        // Sharply: a leaf a little off the angle does not shine at all, or
        // the whole crown would go pale.
        float shine = pow(thrown, 7.0);
        totalEmissiveRadiance += glow * uWet * shine * (0.2 + 0.45 * edgeOn * edgeOn);`
      );
  };
  material.customProgramCacheKey = () => 'rain-shade-tree-leaves-v11';
  return material;
}

/** The trunk, made stouter below its fork. A new geometry; the file's is kept. */
function stoutGeometry(source: BufferGeometry, shape: Shape) {
  const g = source.clone();
  if (shape.stout === 1) return g;
  g.computeBoundingBox();
  const box = g.boundingBox!;
  const at = g.getAttribute('position');
  for (let i = 0; i < at.count; i++) {
    const h = (at.getY(i) - box.min.y) / (box.max.y - box.min.y) / shape.fork;
    const t = Math.min(1, Math.max(0, (h - 0.35) / 0.75));
    const k = shape.stout + (1 - shape.stout) * t * t * (3 - 2 * t);
    at.setX(i, at.getX(i) * k);
    at.setZ(i, at.getZ(i) * k);
  }
  g.computeVertexNormals();
  return g;
}

/** A shade tree of the given trunk at (x, z). */
export function ShadeTree({
  shape: which,
  x,
  z,
}: {
  shape: TreeShape;
  x: number;
  z: number;
}) {
  const shape = SHAPES[which];
  const { sprigs, size } = useControls('나무', {
    sprigs: { label: '잎가지 수', value: 3400, min: 200, max: 6000, step: 50 },
    size: {
      label: '잎 크기 (m)',
      value: 0.3,
      min: 0.1,
      max: 0.45,
      step: 0.01,
    },
  });
  const { scene } = useGLTF(shape.url);
  const leafMap = useTexture(LEAF_URL);
  const wood = useMemo(() => {
    let found: Mesh | null = null;
    scene.traverse((child) => {
      if (!found && child instanceof Mesh) found = child;
    });
    const mesh = found as unknown as Mesh;
    const material = (mesh.material as MeshStandardMaterial).clone();
    material.roughness = 0.9;
    material.metalness = 0;
    material.normalScale.setScalar(0.7);
    // The bark, a little lighter and warmer than its picture.
    material.color.setRGB(1.4, 1.3, 1.15).multiplyScalar(shape.light);
    const geometry = stoutGeometry(mesh.geometry, shape);
    geometry.computeBoundingBox();
    const box = geometry.boundingBox!;
    const height = (box.max.y - box.min.y) * shape.scale.y;
    const sway: Sway = {
      uTree: { value: new Vector3(x, groundHeight(x, z) - SUNK, z) },
      uCrown: {
        value: new Vector3(
          height * shape.fork,
          height,
          Math.max(box.max.x, -box.min.x, box.max.z, -box.min.z) * shape.scale.x
        ),
      },
    };
    return { geometry, material: swaying(material, sway), sway };
  }, [scene, shape, x, z]);
  const leaf = useMemo(() => {
    const map = leafMap.clone();
    map.colorSpace = SRGBColorSpace;
    map.anisotropy = 8;
    map.needsUpdate = true;
    return {
      map,
      geometry: leafGeometry(),
      material: leafMaterial(map, wood.sway),
    };
  }, [leafMap, wood]);
  const hung = useMemo(
    () => hangLeaves(wood.geometry, shape, sprigs, size),
    [wood, shape, sprigs, size]
  );
  // The twigs and sprigs the leaves grow on, as one mesh.
  const twigs = useMemo(() => {
    const geometry = new BufferGeometry();
    geometry.setAttribute(
      'position',
      new Float32BufferAttribute(hung.tubes.at, 3)
    );
    geometry.setAttribute(
      'normal',
      new Float32BufferAttribute(hung.tubes.normal, 3)
    );
    geometry.setAttribute(
      'color',
      new Float32BufferAttribute(hung.tubes.color, 3)
    );
    geometry.setIndex(new Uint32BufferAttribute(hung.tubes.index, 1));
    const material = swaying(
      new MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }),
      wood.sway
    );
    return { geometry, material };
  }, [hung, wood]);
  useEffect(
    () => () => {
      twigs.geometry.dispose();
      twigs.material.dispose();
    },
    [twigs]
  );
  const leaves = useRef<InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = leaves.current!;
    mesh.instanceMatrix = new InstancedBufferAttribute(hung.matrices, 16);
    mesh.instanceColor = new InstancedBufferAttribute(hung.colors, 3);
    mesh.geometry.setAttribute(
      'aOut',
      new InstancedBufferAttribute(hung.outs, 3)
    );
    mesh.geometry.setAttribute(
      'aLeaf',
      new InstancedBufferAttribute(hung.paces, 4)
    );
    mesh.count = hung.count;
  }, [hung, leaf]);
  // The leaves that drip: the lowest one over each half metre of ground,
  // which is where water running down through the crown ends up.
  const drips = useMemo(() => {
    const cell = 0.5;
    const cells = 28;
    const half = (cells * cell) / 2;
    const lowest = new Int32Array(cells * cells).fill(-1);
    const m = hung.matrices;
    const reach = 1 + LEAF_STALK;
    const tipY = (k: number) => m[k * 16 + 13] + m[k * 16 + 5] * reach;
    for (let k = 0; k < hung.count; k++) {
      const i = Math.floor(
        (m[k * 16 + 12] + m[k * 16 + 4] * reach + half) / cell
      );
      const j = Math.floor(
        (m[k * 16 + 14] + m[k * 16 + 6] * reach + half) / cell
      );
      if (i < 0 || j < 0 || i >= cells || j >= cells) continue;
      const c = j * cells + i;
      if (lowest[c] < 0 || tipY(k) < tipY(lowest[c])) lowest[c] = k;
    }
    // In no order, so that any number of them is spread over the crown.
    const picked = [...lowest]
      .filter((k) => k >= 0)
      .map((k, i) => ({ k, at: Math.abs(Math.sin(i * 91.7) * 4375.85) % 1 }))
      .sort((a, b) => a.at - b.at)
      .map((v) => v.k);
    const foot = groundHeight(x, z) - SUNK;
    // For each: where its leaf joins the twig (from the foot of the trunk,
    // as the wind reckons), the leaf's length along itself and along its
    // upper face, how limp it is, and the ground below its tip. With these
    // the bead stays on the tip as the leaf sags and sways.
    const stems = new Float32Array(picked.length * 3);
    const alongs = new Float32Array(picked.length * 3);
    const faces = new Float32Array(picked.length * 4);
    const floors = new Float32Array(picked.length);
    picked.forEach((k, i) => {
      const o = k * 16;
      stems.set([m[o + 12], m[o + 13] + SUNK, m[o + 14]], i * 3);
      alongs.set([m[o + 4] * reach, m[o + 5] * reach, m[o + 6] * reach], i * 3);
      faces.set([m[o + 8] * reach, m[o + 9] * reach, m[o + 10] * reach], i * 4);
      faces[i * 4 + 3] = hung.paces[k * 4 + 1];
      floors[i] =
        groundHeight(
          x + m[o + 12] + m[o + 4] * reach,
          z + m[o + 14] + m[o + 6] * reach
        ) - foot;
    });
    return { stems, alongs, faces, floors };
  }, [hung, x, z]);
  // Tell the rain where the leaves are, so that it stops on them.
  useEffect(() => {
    const cell = 0.25;
    const cells = 56;
    const half = (cells * cell) / 2;
    const count = new Uint16Array(cells * cells);
    const top = new Float32Array(cells * cells);
    const ground = groundHeight(x, z);
    const m = hung.matrices;
    for (let k = 0; k < hung.count; k++) {
      // The middle of the leaf: its stem and half its length along it.
      const i = Math.floor((m[k * 16 + 12] + m[k * 16 + 4] / 2 + half) / cell);
      const j = Math.floor((m[k * 16 + 14] + m[k * 16 + 6] / 2 + half) / cell);
      if (i < 0 || j < 0 || i >= cells || j >= cells) continue;
      count[j * cells + i]++;
      top[j * cells + i] = Math.max(
        top[j * cells + i],
        ground + m[k * 16 + 13] + m[k * 16 + 5] / 2
      );
    }
    setCanopy({ x, z, cell, cells, count, top });
    return () => setCanopy(null);
  }, [hung, x, z]);
  useEffect(
    () => () => {
      wood.geometry.dispose();
      wood.material.dispose();
    },
    [wood]
  );
  useEffect(
    () => () => {
      leaf.map.dispose();
      leaf.geometry.dispose();
      leaf.material.dispose();
    },
    [leaf]
  );
  return (
    <group position={[x, groundHeight(x, z), z]}>
      <mesh
        geometry={wood.geometry}
        material={wood.material}
        position-y={hung.rest - SUNK}
        scale={shape.scale}
      />
      <mesh
        geometry={twigs.geometry}
        material={twigs.material}
        frustumCulled={false}
      />
      <instancedMesh
        // A new mesh for a new number of leaves; the buffers are sized once.
        key={hung.count}
        ref={leaves}
        args={[leaf.geometry, leaf.material, hung.count]}
        frustumCulled={false}
      />
      {/* Its points are placed in the world by their own shader. */}
      {!NO_DRIPS && <TreeDrips {...drips} sway={wood.sway} />}
    </group>
  );
}
useGLTF.preload(SHAPES.old.url);
useGLTF.preload(SHAPES.umbrella.url);
useGLTF.preload(SHAPES.veins.url);
useGLTF.preload(SHAPES.dome.url);
