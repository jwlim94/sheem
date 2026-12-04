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
  RepeatWrapping,
  ShaderMaterial,
  SRGBColorSpace,
  Vector2,
  Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { ThreeEvent } from '@react-three/fiber';
import { SKY_GLSL } from '../atmosphere/skyGlsl';
import { skyUniforms } from '../atmosphere/skyState';
import { baseHeight, type Placed } from '../layout';
import { bar, CLOTH, GLOW, haloTexture, merged } from './parts';

// The tent, built in code (docs/rain-assets.md): a geodesic dome of flat
// triangular panels. The panels toward the sea and those overhead are clear
// and meet in faint seams, so the view is wide and the rain can be seen
// beading and running on them from inside; the rest are pale cloth with
// stitched seams, lit warm by strings of small lamps. The front stands open.
// It stands on a raised deck, so the beds look over the lawn to the sea.
// Inside, three beds side by side, straight on a plain floor sheet. Its sizes come
// from the layout, so the seats and the rain fit.

const BED = '#d9d2c3';
const BLANKET = '#6d6258';
const UNDER = '#2f2b28';
// The floor inside: one plain matte sheet, cool enough to stay neutral under
// the warm lamp, so nothing on it pulls the eye down from the view.
const FLOOR = '#605f63';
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

/** How deep the weave of each cloth reads. */
const WEAVE = {
  floor: new Vector2(0.45, 0.45),
  linen: new Vector2(0.3, 0.3),
  knit: new Vector2(0.4, 0.4),
};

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
  const acrossAt: number[] = [];
  const downAt: number[] = [];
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
      acrossAt.push(across.x, across.y, across.z);
      downAt.push(down.x, down.y, down.z);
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
  panes.setAttribute('aAcross', new Float32BufferAttribute(acrossAt, 3));
  panes.setAttribute('aDown', new Float32BufferAttribute(downAt, 3));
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
 * The clear panels: nearly nothing to see but the rain on them. A drop
 * lands and beads where it fell. Small beads stay put until they dry; a big
 * one, once it has gathered enough, lets go and slides down the panel,
 * shrinking as it leaves a thin wet trail, and a new drop lands somewhere
 * else. Each bead is drawn as the small lens it is: it shows the real sky
 * behind it upside down, dark at its rim, with a glint from the lamps.
 */
function paneMaterial() {
  return new ShaderMaterial({
    uniforms: { ...skyUniforms, uLamp: lampLevel },
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    vertexShader: /* glsl */ `
      attribute vec2 aPlane;
      attribute vec3 aAcross;
      attribute vec3 aDown;
      attribute float aSteep;
      varying vec2 vPlane;
      varying float vSteep;
      varying vec3 vNormal;
      varying vec3 vAcross;
      varying vec3 vDown;
      varying vec3 vToEye;
      void main() {
        vPlane = aPlane;
        vSteep = aSteep;
        vec4 w = modelMatrix * vec4(position, 1.0);
        vNormal = normalize(mat3(modelMatrix) * normal);
        vAcross = normalize(mat3(modelMatrix) * aAcross);
        vDown = normalize(mat3(modelMatrix) * aDown);
        vToEye = cameraPosition - w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader: /* glsl */ `
      ${SKY_GLSL}
      uniform float uRain;
      uniform float uLamp;
      varying vec2 vPlane;
      varying float vSteep;
      varying vec3 vNormal;
      varying vec3 vAcross;
      varying vec3 vDown;
      varying vec3 vToEye;

      // The drop over this spot, if one is: xy where on the drop the spot
      // is (the centre is 0, the rim is length 1), z how much it covers.
      // "d" is the spot's place from the drop's centre and "r" its size.
      vec3 bead(vec2 d, float r, float lump) {
        // A little taller than wide and never quite round.
        d.y *= 0.86;
        float turn = atan(d.y, d.x);
        float edge = r * (1.0 + 0.06 * sin(turn * 3.0 + lump * 30.0) + 0.03 * sin(turn * 5.0 + lump * 70.0));
        float far = length(d) / max(edge, 1e-4);
        return vec3(d / max(edge, 1e-4), smoothstep(1.0, 0.86, far));
      }

      // The big drops, in cells of this size, and how long one takes to
      // slide off.
      const float BIG = 0.13;
      const float BIG_SEED = 41.0;
      const float SLIDE = 4.5;

      // When a sliding drop last passed over the spot "c": the time on the
      // clock, or long ago if none has.
      float sweptAt(vec2 c) {
        float last = -1e5;
        vec2 here = floor(c / BIG);
        for (int k = 0; k < 8; k++) {
          vec2 id = here - vec2(0.0, float(k));
          float h = hash12(id + BIG_SEED);
          float period = mix(46.0, 18.0, uRain) * (0.7 + 0.6 * h);
          float round = floor(uClock / period + h * 23.0);
          // This turn's drop, and the one before it.
          for (int back = 0; back < 2; back++) {
            float r = round - float(back);
            vec2 key = id + BIG_SEED + r * 0.53;
            if (hash12(key + 8.7) > 0.12 + 0.4 * uRain) continue;
            if (hash12(key + 6.3) > 0.6) continue;
            vec2 centre = (id + 0.3 + 0.4 * vec2(hash12(key + 1.3), hash12(key + 2.7))) * BIG;
            float size = BIG * (0.07 + 0.08 * hash12(key + 4.1));
            float reach = (0.35 + 0.55 * hash12(key + 9.9)) * (0.45 + 0.8 * vSteep);
            float along = c.y - centre.y;
            if (along < 0.0 || along > reach) continue;
            float wander = sin(along * 26.0 + h * 40.0) * 0.007;
            if (abs(c.x - centre.x - wander) > size + 0.01) continue;
            // It slides faster as it goes: the square root undoes that.
            float t = (r + 1.0 - h * 23.0) * period - SLIDE * (1.0 - sqrt(along / reach));
            if (t <= uClock) last = max(last, t);
          }
        }
        return last;
      }

      // Small beads: they land, sit a while, and dry.
      vec3 smallBeads(vec2 p, float cell, float seed) {
        vec2 id = floor(p / cell);
        float h = hash12(id + seed);
        float period = mix(30.0, 14.0, h);
        float turn = uClock / period + h * 19.0;
        float round = floor(turn);
        float life = fract(turn);
        vec2 key = id + seed + round * 0.37;
        float there = step(hash12(key + 8.7), 0.1 + 0.5 * uRain);
        vec2 centre = (id + 0.28 + 0.44 * vec2(hash12(key + 1.3), hash12(key + 2.7))) * cell;
        float size = cell * (0.08 + 0.2 * hash12(key + 4.1));
        // It lands at once, a touch splayed, and shrinks away at the end.
        size *= (1.0 + 0.35 * exp(-life * 220.0)) * (1.0 - smoothstep(0.82, 1.0, life));
        vec3 b = bead(p - centre, size, h);
        // A drop sliding past takes the bead with it; the spot stays bare
        // until a new drop lands there.
        float born = (round - h * 19.0) * period;
        b.z *= there * step(sweptAt(centre), born);
        return b;
      }

      // Big beads: some of them let go and slide down. xyz as bead; "trail"
      // is the wet line a sliding one leaves.
      vec3 bigBeads(vec2 p, out float trail) {
        float cell = BIG;
        float seed = BIG_SEED;
        vec3 best = vec3(0.0);
        trail = 0.0;
        vec2 here = floor(p / cell);
        // A drop that has slid is below the cell it landed in, so look in
        // the cells above this one too.
        for (int k = 0; k < 8; k++) {
          vec2 id = here - vec2(0.0, float(k));
          float h = hash12(id + seed);
          float period = mix(46.0, 18.0, uRain) * (0.7 + 0.6 * h);
          float turn = uClock / period + h * 23.0;
          float round = floor(turn);
          float life = fract(turn);
          vec2 key = id + seed + round * 0.53;
          if (hash12(key + 8.7) > 0.12 + 0.4 * uRain) continue;
          vec2 centre = (id + 0.3 + 0.4 * vec2(hash12(key + 1.3), hash12(key + 2.7))) * cell;
          float size = cell * (0.07 + 0.08 * hash12(key + 4.1));
          // It grows as more rain joins it.
          size *= (1.0 + 0.3 * exp(-life * 300.0)) * (0.7 + 0.3 * smoothstep(0.0, 0.7, life));
          // The last few seconds: it slides, faster as it goes, and thins.
          float slides = step(hash12(key + 6.3), 0.6);
          float go = clamp((life - (1.0 - SLIDE / period)) * period / SLIDE, 0.0, 1.0);
          float fall = slides * go * go * (0.35 + 0.55 * hash12(key + 9.9)) * (0.45 + 0.8 * vSteep);
          // It gathers the beads in its way and swells, then runs out.
          size *= (1.0 + 0.3 * slides * go) * (1.0 - smoothstep(0.8, 1.0, go));
          // One that does not slide dries where it is.
          size *= mix(1.0 - smoothstep(0.88, 1.0, life), 1.0, slides);
          vec2 at = centre + vec2(sin(fall * 26.0 + h * 40.0) * 0.007 * slides, fall);
          vec3 b = bead(p - at, size, h);
          if (b.z > best.z) best = b;
          // Its trail, from where it sat to where it is, fading behind it.
          float along = p.y - centre.y;
          float wander = sin(along * 26.0 + h * 40.0) * 0.007;
          float line = smoothstep(0.004, 0.0015, abs(p.x - centre.x - wander));
          trail = max(trail, line * step(0.0, along) * step(along, fall) * exp(-(fall - along) / 0.22) * (1.0 - go * go));
        }
        return best;
      }

      void main() {
        vec3 look = -normalize(vToEye);
        float facing = abs(dot(normalize(vNormal), look));
        float sheen = pow(1.0 - facing, 3.0);

        float trail;
        vec3 drop = bigBeads(vPlane, trail);
        vec3 small = smallBeads(vPlane, 0.045, 0.0);
        if (small.z > drop.z) drop = small;
        small = smallBeads(vPlane + 3.7, 0.022, 17.0);
        if (small.z > drop.z) drop = small;

        float day = mix(1.0, 0.25, uPhase);
        vec3 lamp = vec3(1.0, 0.85, 0.64) * uLamp;
        vec3 pane = vec3(0.56, 0.64, 0.78) * day * 0.35 + lamp * 0.05;
        vec3 col = pane;
        float alpha = 0.05 + 0.3 * sheen + trail * 0.16;
        col += vec3(0.3, 0.34, 0.4) * day * trail;

        if (drop.z > 0.003) {
          // The drop is a dome of water. Light through it is bent across
          // its centre, so it shows what is behind it upside down: the sky
          // at its bottom, the ground and the sea at its top.
          vec2 n = drop.xy;
          float up = sqrt(max(1.0 - dot(n, n), 0.0));
          vec3 dir = normalize(look - 0.8 * (n.x * vAcross + n.y * vDown));
          vec3 sky = skyColor(normalize(vec3(dir.x, abs(dir.y), dir.z)), 0.0);
          vec3 low = skyColor(normalize(vec3(dir.x, 0.02, dir.z)), 0.0) * 0.55;
          // The turn from ground to sky is soft: a hard line across a drop
          // made it look like an eye.
          vec3 through = mix(low, sky, smoothstep(-0.45, 0.45, dir.y)) * 1.4;
          // A little darker toward the rim, where the water turns the light
          // away, with a brighter edge along the bottom where it gathers.
          through *= 0.6 + 0.4 * up;
          through += sky * 0.7 * smoothstep(0.55, 1.0, n.y) * (1.0 - up);
          // The glint: the lamps inside, and the sky's own light.
          float glint = smoothstep(0.3, 0.0, length(n - vec2(-0.32, -0.42)));
          through += (lamp * 0.45 + sky * 1.6 + 0.01) * glint;
          through += lamp * 0.02 * up;
          col = mix(col, through, drop.z);
          alpha = mix(alpha, 0.7, drop.z);
        }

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
    const tone = 0.93 + 0.07 * (seed / 2147483647);
    const v = (k: number) => Math.round(k * tone);
    ctx.fillStyle = `rgb(${v(146)},${v(128)},${v(108)})`;
    ctx.fillRect(0, (i * n) / boards, n, n / boards);
    ctx.fillStyle = 'rgba(40,30,22,0.28)';
    ctx.fillRect(0, (i * n) / boards, n, 1.5);
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/**
 * Lays a part's texture flat over the tent's floor, seen from above: the
 * whole width of the dome is 0 to 1. One drawing of where things stand can
 * then shade everything under it.
 */
function flatUv(g: BufferGeometry, radius: number) {
  const at = g.getAttribute('position');
  const uv = new Float32Array(at.count * 2);
  for (let i = 0; i < at.count; i++) {
    uv[i * 2] = at.getX(i) / (radius * 2) + 0.5;
    uv[i * 2 + 1] = at.getZ(i) / (radius * 2) + 0.5;
  }
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  return g;
}

type Patch = { x: number; z: number; w: number; d: number };

/**
 * The dark that gathers where one thing rests on another, drawn from above:
 * white, with a soft shadow spreading `spread` metres out from each patch.
 * With `rim`, the floor also dims toward the foot of the dome's wall.
 */
function contactTexture(
  radius: number,
  patches: Patch[],
  spread: number,
  depth: number,
  rim = 0
) {
  const n = 1024;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const ctx = c.getContext('2d')!;
  const px = n / (radius * 2);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, n, n);
  if (rim > 0) {
    const g = ctx.createRadialGradient(
      n / 2,
      n / 2,
      n * 0.34,
      n / 2,
      n / 2,
      n / 2
    );
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, `rgba(0,0,0,${rim})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, n, n);
  }
  const steps = 14;
  ctx.fillStyle = `rgba(0,0,0,${1 - Math.pow(1 - depth, 1 / steps)})`;
  for (const p of patches) {
    for (let i = 0; i < steps; i++) {
      const grow = spread * (1 - i / steps);
      ctx.beginPath();
      ctx.roundRect(
        (p.x - p.w / 2 - grow + radius) * px,
        (p.z - p.d / 2 - grow + radius) * px,
        (p.w + grow * 2) * px,
        (p.d + grow * 2) * px,
        (grow + 0.06) * px
      );
      ctx.fill();
    }
  }
  const t = new CanvasTexture(c);
  t.flipY = false;
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/**
 * The weave of cloth as a normal map: threads crossing over and under, each
 * a little uneven. `tile` is how many metres four threads take, across a
 * floor `radius` wide.
 */
function weaveTexture(radius: number, tile: number) {
  const n = 64;
  const threads = 4;
  let seed = 11;
  const rough = new Float32Array(n * n);
  for (let i = 0; i < rough.length; i++) {
    seed = (seed * 16807) % 2147483647;
    rough[i] = seed / 2147483647;
  }
  const height = (i: number, j: number) => {
    const x = ((i + n) % n) / n;
    const y = ((j + n) % n) / n;
    const turn = Math.PI * 2 * threads;
    return (
      Math.cos(turn * x) * Math.cos(turn * y) * 0.5 +
      rough[((j + n) % n) * n + ((i + n) % n)] * 0.18
    );
  };
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const ctx = c.getContext('2d')!;
  const image = ctx.createImageData(n, n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const dx = height(i + 1, j) - height(i - 1, j);
      const dy = height(i, j + 1) - height(i, j - 1);
      const len = Math.hypot(dx, dy, 1);
      const k = (j * n + i) * 4;
      image.data[k] = (-dx / len) * 127 + 128;
      image.data[k + 1] = (-dy / len) * 127 + 128;
      image.data[k + 2] = (1 / len) * 127 + 128;
      image.data[k + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  const t = new CanvasTexture(c);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.repeat.setScalar((radius * 2) / tile);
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
  // Where each rests, from above, for the shadows under them.
  const onFloor: Patch[] = [];
  const onBed: Patch[] = [];
  for (const seat of place.seats) {
    const [x, , z] = seat.eye;
    onFloor.push({ x, z: z - 0.35, w: 0.95, d: 2.1 });
    onBed.push(
      { x, z: z - 0.8, w: 1.03, d: 1.25 },
      { x, z: z + 0.36, w: 0.66, d: 0.4 }
    );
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
      ),
      // The rise of legs under the blanket.
      new RoundedBoxGeometry(0.5, 0.2, 1.1, 5, 0.1).translate(
        x,
        top + 0.17,
        z - 0.82
      )
    );
    pillows.push(
      new RoundedBoxGeometry(0.7, 0.22, 0.55, 5, 0.1)
        .rotateX(-0.6)
        .translate(x, top + 0.36, z + 0.42)
    );
  }

  // The raised deck the dome stands on: boards reaching a little beyond the
  // dome, and a dark base set back under them.
  const lift = place.lift ?? 0;
  const reach = radius + (place.apron ?? 0);
  const platform: BufferGeometry[] = [];
  const base: BufferGeometry[] = [];
  if (lift > 0) {
    platform.push(
      new CylinderGeometry(reach, reach, 0.12, 56).translate(0, -0.06, 0)
    );
    base.push(
      new CylinderGeometry(reach - 0.3, reach - 0.3, lift - 0.12, 40).translate(
        0,
        -0.12 - (lift - 0.12) / 2,
        0
      )
    );
  }

  return {
    ...dome,
    deck: flatUv(deck, radius),
    platform: platform.length ? merged(platform) : new BufferGeometry(),
    base: base.length ? merged(base) : new BufferGeometry(),
    beds: flatUv(merged(beds), radius),
    blankets: flatUv(merged(blankets), radius),
    pillows: flatUv(merged(pillows), radius),
    boards: boardsTexture(),
    floorShade: contactTexture(radius, onFloor, 0.18, 0.55, 0.3),
    bedShade: contactTexture(radius, onBed, 0.1, 0.5),
    canvas: weaveTexture(radius, 0.05),
    linen: weaveTexture(radius, 0.028),
    knit: weaveTexture(radius, 0.045),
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
      parts.floorShade.dispose();
      parts.bedShade.dispose();
      parts.canvas.dispose();
      parts.linen.dispose();
      parts.knit.dispose();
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
      <mesh geometry={parts.platform}>
        <meshStandardMaterial map={parts.boards} roughness={0.85} />
      </mesh>
      <mesh geometry={parts.base}>
        <meshStandardMaterial color={UNDER} roughness={1} />
      </mesh>
      <mesh geometry={parts.deck}>
        <meshStandardMaterial
          color={FLOOR}
          map={parts.floorShade}
          normalMap={parts.canvas}
          normalScale={WEAVE.floor}
          roughness={1}
        />
      </mesh>
      <mesh geometry={parts.beds}>
        <meshStandardMaterial
          color={BED}
          map={parts.bedShade}
          normalMap={parts.linen}
          normalScale={WEAVE.linen}
          roughness={1}
        />
      </mesh>
      <mesh geometry={parts.blankets}>
        <meshStandardMaterial
          color={BLANKET}
          normalMap={parts.knit}
          normalScale={WEAVE.knit}
          roughness={1}
        />
      </mesh>
      <mesh geometry={parts.pillows}>
        <meshStandardMaterial
          color={PILLOW}
          normalMap={parts.linen}
          normalScale={WEAVE.linen}
          roughness={1}
        />
      </mesh>
    </group>
  );
}
