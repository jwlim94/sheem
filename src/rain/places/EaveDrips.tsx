import { useEffect, useMemo } from 'react';
import {
  AdditiveBlending,
  BufferGeometry,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  PlaneGeometry,
  ShaderMaterial,
} from 'three';
import { skyUniforms } from '../atmosphere/skyState';
import { groundHeight, type Placed } from '../layout';
import { landing } from '../weather/cover';
import { viewScale } from '../weather/view';
import { wetUniform } from '../weather/wet';
import { windUniform } from '../weather/wind';

// Water off the eaves (docs/rain-assets.md). Rain that lands on a tin roof
// runs down its furrows and leaves the edge in a row of threads, one to a
// furrow: single drops in a drizzle, strings of drops in steady rain, nearly
// unbroken streams in a downpour. It is what one stands under an eave to
// watch. Each thread is one upright strip from the roof's edge to the
// ground, on which the falling drops are drawn, and a small burst where
// they land.

/** How far apart the roof's furrows are along its edge, metres. */
const FURROW = 0.21;

const COMMON = /* glsl */ `
uniform float uClock;
uniform float uPhase;
uniform float uRain;
uniform float uWet;
// How much water this thread carries, 0 to 1: the rain's, and for a while
// after it stops, what is still running off the wet roof.
float eaveFlow(float own) {
  return max(uRain, 0.12 * uWet) * (0.55 + 0.9 * own);
}
// Drops leave the edge this often, and each lasts this much of the gap
// between them: a thread closes up as the rain grows.
float eaveRate(float own) { return 2.0 + 5.0 * own; }
float eaveFill(float flow) { return clamp(0.06 + 0.7 * flow, 0.0, 0.8); }
// Like the rain, it shows by the light it catches; near the lit door it
// catches the lamp.
vec3 eaveTint(float lamp) {
  vec3 cool = mix(vec3(0.75, 0.8, 0.9), vec3(0.42, 0.55, 0.85), uPhase) * mix(1.0, 0.55, uPhase);
  return cool + vec3(1.0, 0.78, 0.5) * lamp * 0.9;
}
`;

const THREAD_VERTEX = /* glsl */ `
${COMMON}
uniform vec2 uWind;
attribute vec3 aTop;
attribute vec4 aThread;
varying vec2 vUv;
varying float vFall;
varying vec2 vOwn;
varying float vLamp;
varying float vAlpha;

void main() {
  // aThread: how far it falls, two numbers of its own, how much lamplight.
  vFall = aThread.x;
  vOwn = aThread.yz;
  vLamp = aThread.w;
  vUv = vec2(position.x + 0.5, 0.5 - position.y);
  vec3 top = (modelMatrix * vec4(aTop, 1.0)).xyz;
  float fallen = vUv.y * vFall;
  // The time a drop has been falling when it is this far down.
  float since = sqrt(2.0 * fallen / 9.8);
  vec3 at = top - vec3(0.0, fallen, 0.0);
  // The wind carries it a little as it falls.
  at.xz += uWind * since * 0.16;
  vec3 toEye = cameraPosition - at;
  float dist = length(toEye);
  vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), toEye));
  // Never thinner than about a pixel and a half, or it would break up.
  float width = max(0.009, dist * 0.0013);
  at += side * position.x * width;
  vAlpha = smoothstep(0.25, 0.9, dist) * smoothstep(34.0, 16.0, dist) * clamp(0.009 / width, 0.25, 1.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0);
  if (eaveFlow(vOwn.x) < 0.004) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
`;

const THREAD_FRAGMENT = /* glsl */ `
${COMMON}
varying vec2 vUv;
varying float vFall;
varying vec2 vOwn;
varying float vLamp;
varying float vAlpha;

void main() {
  float fallen = vUv.y * vFall;
  float since = sqrt(2.0 * fallen / 9.8);
  float flow = eaveFlow(vOwn.x);
  // Which drop this is: they leave the edge one after another, so a spot
  // further down shows the drop that left earlier.
  float turn = (uClock - since) * eaveRate(vOwn.y) + vOwn.x * 31.0;
  float along = fract(turn);
  float fill = eaveFill(flow);
  // A drop is bright at its head and thins to its tail; in a downpour the
  // tails join the next head.
  float drop = smoothstep(fill, fill * 0.55, along) * smoothstep(0.0, 0.05, along);
  // It gathers for a moment at the edge before it lets go.
  float gathers = smoothstep(0.0, 0.03, vUv.y);
  float across = 1.0 - abs(vUv.x * 2.0 - 1.0);
  across = across * across * (3.0 - 2.0 * across);
  // Faster further down, so each drop is longer and fainter there.
  float thin = 1.0 / (1.0 + 0.5 * since * 9.8 / 3.0);
  float shape = drop * across * gathers * mix(1.0, thin, 0.6);
  // Water is not a rod of light: it wavers as it falls.
  float wavers = 0.65 + 0.35 * sin(turn * 23.0 + vUv.y * 40.0);
  gl_FragColor = vec4(eaveTint(vLamp) * shape * wavers * vAlpha * (0.15 + 0.07 * flow), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const BURST_VERTEX = /* glsl */ `
${COMMON}
uniform vec2 uWind;
uniform float uScale;
attribute vec4 aThread;
attribute float aSoft;
varying float vAge;
varying float vLamp;
varying float vAlpha;
varying float vSoft;

void main() {
  float since = sqrt(2.0 * aThread.x / 9.8);
  float flow = eaveFlow(aThread.y);
  // The drop arriving now is the one that left the edge that long ago.
  float turn = (uClock - since) * eaveRate(aThread.z) + aThread.y * 31.0;
  vAge = fract(turn) / max(eaveFill(flow), 0.2);
  vLamp = aThread.w;
  vSoft = aSoft;
  vec3 at = (modelMatrix * vec4(position, 1.0)).xyz;
  at.xz += uWind * since * 0.16;
  float size = mix(0.16, 0.09, aSoft) * (0.8 + 0.4 * aThread.y);
  at.y += size * 0.5;
  vec4 mv = viewMatrix * vec4(at, 1.0);
  float dist = -mv.z;
  vAlpha = smoothstep(30.0, 14.0, dist) * smoothstep(0.3, 1.0, dist) * (0.5 + 0.5 * flow);
  gl_PointSize = max(2.0, size * uScale / max(dist, 0.1));
  gl_Position = projectionMatrix * mv;
  if (flow < 0.004) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
`;

const BURST_FRAGMENT = /* glsl */ `
${COMMON}
varying float vAge;
varying float vLamp;
varying float vAlpha;
varying float vSoft;

void main() {
  // x: -1 to 1 across, y: 0 at the ground to 2 at the top.
  vec2 p = vec2(gl_PointCoord.x * 2.0 - 1.0, (1.0 - gl_PointCoord.y) * 2.0);
  float a = clamp(vAge, 0.0, 1.0);
  // Where the thread lands the ground is always wet and working: a low
  // flat flash that spreads, and on hard ground a small crown thrown up.
  float wide = 0.3 + 0.6 * a;
  float flash = exp(-p.x * p.x / (wide * wide)) * exp(-p.y * p.y / 0.02) * (1.0 - a * 0.6);
  float crown = exp(-pow(abs(p.x) - 0.45 * a, 2.0) / 0.012)
    * smoothstep(0.0, 0.1, p.y) * smoothstep(0.75 * sin(a * 3.14159) + 0.08, 0.0, p.y) * (1.0 - a);
  float shape = flash * 0.6 + crown * 0.7 * (1.0 - vSoft);
  gl_FragColor = vec4(eaveTint(vLamp) * shape * vAlpha * 0.3, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

interface Props {
  place: Placed;
  /** Half the roof's length and half its depth at its edge, metres. */
  half: [number, number];
  /** The height of the roof's edge above the place's base, metres. */
  edge: number;
  /** The place's base height in the world. */
  base: number;
}

/**
 * The threads of water along all four edges of a roof. It is drawn in the
 * place's own frame, so it goes inside the place's group.
 */
export function EaveDrips({ place, half, edge, base }: Props) {
  const made = useMemo(() => {
    const a = (-place.facing * Math.PI) / 180;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    const tops: number[] = [];
    const threads: number[] = [];
    const feet: number[] = [];
    const softs: number[] = [];
    let n = 0;
    const add = (lx: number, lz: number) => {
      // Where this thread comes down, in the world.
      const wx = place.x + lx * cos + lz * sin;
      const wz = place.z - lx * sin + lz * cos;
      const ground = Math.max(groundHeight(wx, wz), 0);
      const fall = base + edge - ground;
      const own = Math.abs(Math.sin((n + 1) * 12.9898) * 43758.5453) % 1;
      const pace = Math.abs(Math.sin((n + 1) * 78.233) * 12345.678) % 1;
      // Lamplight from the doors, which are in the middle of the long walls.
      const lamp =
        Math.exp(-(lx * lx) / 9) * (Math.abs(lz) > half[1] - 0.1 ? 1 : 0.15);
      tops.push(lx, edge, lz);
      threads.push(fall, own, pace, lamp);
      feet.push(lx, ground - base, lz);
      softs.push(landing(wx, wz).soft);
      n++;
    };
    // One to a furrow, all the way round; none quite at the corners.
    for (let x = -half[0] + FURROW; x < half[0]; x += FURROW)
      for (const z of [-half[1], half[1]]) add(x, z);
    for (let z = -half[1] + FURROW; z < half[1]; z += FURROW)
      for (const x of [-half[0], half[0]]) add(x, z);

    const quad = new PlaneGeometry(1, 1);
    const thread = new InstancedBufferGeometry();
    thread.index = quad.index;
    thread.setAttribute('position', quad.getAttribute('position'));
    thread.setAttribute(
      'aTop',
      new InstancedBufferAttribute(new Float32Array(tops), 3)
    );
    thread.setAttribute(
      'aThread',
      new InstancedBufferAttribute(new Float32Array(threads), 4)
    );
    thread.instanceCount = n;
    const burst = new BufferGeometry();
    burst.setAttribute('position', new Float32BufferAttribute(feet, 3));
    burst.setAttribute('aThread', new Float32BufferAttribute(threads, 4));
    burst.setAttribute('aSoft', new Float32BufferAttribute(softs, 1));
    const uniforms = {
      uClock: skyUniforms.uClock,
      uPhase: skyUniforms.uPhase,
      uRain: skyUniforms.uRain,
      uWet: wetUniform,
      uWind: windUniform,
      uScale: viewScale,
    };
    const drawn = {
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
    };
    return {
      quad,
      thread,
      burst,
      threadMaterial: new ShaderMaterial({
        vertexShader: THREAD_VERTEX,
        fragmentShader: THREAD_FRAGMENT,
        uniforms,
        ...drawn,
      }),
      burstMaterial: new ShaderMaterial({
        vertexShader: BURST_VERTEX,
        fragmentShader: BURST_FRAGMENT,
        uniforms,
        ...drawn,
      }),
    };
  }, [place, half, edge, base]);
  useEffect(
    () => () => {
      made.quad.dispose();
      made.thread.dispose();
      made.burst.dispose();
      made.threadMaterial.dispose();
      made.burstMaterial.dispose();
    },
    [made]
  );
  return (
    <>
      {/* Drawn after the sea, like the rain: the sea is see-through and
          is otherwise painted over whatever of this lies in front of it. */}
      <mesh
        geometry={made.thread}
        material={made.threadMaterial}
        frustumCulled={false}
        renderOrder={2}
      />
      <points
        geometry={made.burst}
        material={made.burstMaterial}
        frustumCulled={false}
        renderOrder={2}
      />
    </>
  );
}
