import { MeshStandardMaterial, Vector3 } from 'three';
import { skyUniforms } from '../atmosphere/skyState';
import { wetUniform } from '../weather/wet';
import { WIND_MAX, windUniform } from '../weather/wind';

/** What the wind needs to know of one tree. */
export interface Sway {
  /** The foot of the trunk in the world. */
  uTree: { value: Vector3 };
  /** Where the trunk forks, the top of the crown and its reach, metres. */
  uCrown: { value: Vector3 };
}

// How the wind moves the tree (docs/rain-assets.md). One field of movement
// for the wood, the sprigs and the leaves, so a leaf stays on its twig: the
// trunk stands still, and the higher and farther out a point is, the more
// it gives. The crown leans downwind and rocks as gusts cross it, each
// bough a little out of step with the next; now and then the wind drops or
// picks up. Each leaf also turns on its own stem.
export const SWAY_GLSL = `
uniform float uClock;
uniform vec2 uWind;
uniform vec3 uTree;
uniform vec3 uCrown;
const float WIND_MAX = ${WIND_MAX.toFixed(4)};
// How hard it blows now, 0 to 1: the set strength, rising and falling.
float windNow() {
  float lull = 0.6 + 0.4 * sin(uClock * 0.13) * sin(uClock * 0.057 + 2.0);
  return length(uWind) / WIND_MAX * lull;
}
vec2 windWay() {
  float speed = length(uWind);
  return speed > 1e-4 ? uWind / speed : vec2(-1.0, 0.0);
}
// The gust crossing the point p (metres from the foot of the trunk), 0 to 1.
float gustAt(vec3 p) {
  return 0.5 + 0.5 * sin(dot(p.xz, windWay()) * 0.45 - uClock * 1.3);
}
vec3 treeSway(vec3 p) {
  vec2 way = windWay();
  float up = clamp((p.y - uCrown.x) / (uCrown.y - uCrown.x), 0.0, 1.0);
  float out_ = clamp(length(p.xz) / uCrown.z, 0.0, 1.0);
  float give = up * (0.25 + 0.75 * out_ * out_);
  // Metres moved at the tips; a breath of it even in still air.
  float a = 0.015 + 0.4 * windNow();
  float gust = gustAt(p);
  float across = sin(dot(p.xz, vec2(-way.y, way.x)) * 0.8 + p.y * 0.6 + uClock * 0.9);
  float bough = sin(p.x * 1.7 + p.y * 1.3 + p.z * 1.9 + uClock * 2.3);
  float along = a * (0.35 + 0.65 * gust + 0.2 * bough);
  float side = a * 0.3 * across;
  float drop = a * (0.15 * bough - 0.3 * gust);
  return give * vec3(way.x * along - way.y * side, drop, way.y * along + way.x * side);
}
`;

/** Makes a material's surface move with the tree. Not for the leaves. */
export function swaying<T extends MeshStandardMaterial>(
  material: T,
  sway: Sway
) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uClock = skyUniforms.uClock;
    shader.uniforms.uWind = windUniform;
    shader.uniforms.uTree = sway.uTree;
    shader.uniforms.uCrown = sway.uCrown;
    shader.vertexShader = `${SWAY_GLSL}${shader.vertexShader}`.replace(
      '#include <project_vertex>',
      `vec4 swayAt = modelMatrix * vec4(transformed, 1.0);
      swayAt.xyz += treeSway(swayAt.xyz - uTree);
      vec4 mvPosition = viewMatrix * swayAt;
      gl_Position = projectionMatrix * mvPosition;`
    );
    // Wet bark is darker and has a dull shine.
    shader.uniforms.uWet = wetUniform;
    shader.fragmentShader = `uniform float uWet;
${shader.fragmentShader}`
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        diffuseColor.rgb *= mix(1.0, 0.68, uWet);
        #ifdef USE_COLOR
          // Green wood is young and thin, out among the leaves: it takes
          // the light as they do, not as the dark bark does.
          diffuseColor.rgb *= 1.0 + 1.6 * clamp((vColor.g - vColor.r) * 5.0, 0.0, 1.0);
        #endif`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.5, uWet);`
      );
  };
  material.customProgramCacheKey = () => 'rain-shade-tree-wood-v3';
  return material;
}
