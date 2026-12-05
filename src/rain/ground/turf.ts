import {
  ClampToEdgeWrapping,
  DataTexture,
  LinearFilter,
  MeshStandardMaterial,
  RedFormat,
  UnsignedByteType,
} from 'three';
import { MAP_SIZE } from '../layout';
import { wetUniform } from '../weather/wet';
import { grassCover } from './grassField';

// The island's lawn: a kept, close-mown park lawn. Grass that dense is a
// surface, not separate blades, so it is drawn as the ground's own texture:
// fine fibres up close, soft mottling from further away.
//
// To give it a pile that really stands up from the ground, the lawn is also
// drawn as a stack of thin layers above the ground, each one keeping only the
// spots where the grass reaches that high (the way fur is drawn). Seen from
// above it is one surface; seen along the ground, and at the edge of a path,
// it has depth.

/** How high the pile stands above the ground, metres. */
export const PILE_HEIGHT = 0.08;
/** Layers the pile is drawn in. */
export const PILE_LAYERS = 8;

const CELLS = 800; // 0.1 m per cell

/** Where the lawn grows, over the whole map: 0 = bare, 1 = turf. */
function coverMap() {
  const data = new Uint8Array(CELLS * CELLS);
  for (let j = 0; j < CELLS; j++) {
    for (let i = 0; i < CELLS; i++) {
      const x = ((i + 0.5) / CELLS - 0.5) * MAP_SIZE;
      const z = ((j + 0.5) / CELLS - 0.5) * MAP_SIZE;
      data[j * CELLS + i] = Math.round(grassCover(x, z) * 255);
    }
  }
  const t = new DataTexture(data, CELLS, CELLS, RedFormat, UnsignedByteType);
  t.magFilter = t.minFilter = LinearFilter;
  t.wrapS = t.wrapT = ClampToEdgeWrapping;
  t.needsUpdate = true;
  return t;
}

/** 1 = the lawn is drawn, 0 = the plain greybox ground. Set from the panel. */
export const turfShown = { value: 1 };

/**
 * The ground's material: the greybox colour, with the lawn drawn over it.
 * With `pile` it is instead one of the lawn's raised layers, for a geometry
 * carrying the per-instance attribute `aLayer` (0 to 1, the layer's height).
 */
function lawnMaterial(color: string, cover: DataTexture, pile: boolean) {
  const material = new MeshStandardMaterial({ color, flatShading: true });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTurfCover = { value: cover };
    shader.uniforms.uTurfShown = turfShown;
    shader.uniforms.uWet = wetUniform;
    shader.vertexShader = /* glsl */ `
      varying vec3 vTurfWorld;
      varying vec3 vTurfNormal;
      varying float vTurfLayer;
      ${pile ? 'attribute float aLayer;' : ''}
      ${shader.vertexShader}`.replace(
      '#include <begin_vertex>',
      /* glsl */ `
      #include <begin_vertex>
      vTurfLayer = ${pile ? 'aLayer' : '0.0'};
      transformed.y += vTurfLayer * ${PILE_HEIGHT.toFixed(3)};
      vTurfWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
      vTurfNormal = normalMatrix * normal;
      `
    );
    shader.fragmentShader = /* glsl */ `
      uniform sampler2D uTurfCover;
      uniform float uTurfShown;
      uniform float uWet;
      varying vec3 vTurfWorld;
      varying vec3 vTurfNormal;
      varying float vTurfLayer;
      // How wet the sand is at this spot, for its shine.
      float sandWet;
      float turfHash(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }
      float turfNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(turfHash(i), turfHash(i + vec2(1.0, 0.0)), f.x),
          mix(turfHash(i + vec2(0.0, 1.0)), turfHash(i + 1.0), f.x),
          f.y
        );
      }
      // The pile: blades a few millimetres across, in tufts a couple of
      // centimetres across. xy fade each scale out where it would be finer
      // than a pixel, leaving an even surface.
      float turfPile(vec2 p, vec2 seen) {
        return mix(0.5, turfNoise(p * 170.0), seen.x) * 0.64
          + mix(0.5, turfNoise(p * 60.0 + 9.0), seen.y) * 0.36;
      }
      ${shader.fragmentShader}`
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
      #include <color_fragment>
      vec2 turfAt = vTurfWorld.xz;
      float turfCover = texture2D(uTurfCover, turfAt / ${MAP_SIZE.toFixed(1)} + 0.5).r;
      float turfAmount = smoothstep(0.02, 0.3, turfCover) * uTurfShown;
      // The lawn rounds down to nothing at its edge.
      float turfEdge = smoothstep(0.5, 0.9, turfCover);
      float turfPixel = length(fwidth(turfAt));
      vec2 turfSeen = 1.0 - smoothstep(0.3, 1.0, turfPixel * vec2(170.0, 60.0));
      float pile = turfPile(turfAt, turfSeen);
      vec2 turfSlope = vec2(
        turfPile(turfAt + vec2(0.002, 0.0), turfSeen),
        turfPile(turfAt + vec2(0.0, 0.002), turfSeen)
      ) - pile;
      // Mottling a stride or two across, as any real lawn has.
      float mottle = turfNoise(turfAt * 0.8) * 0.6 + turfNoise(turfAt * 0.27 + 3.0) * 0.4;
      // How high the grass stands here, 0 to 1 of the pile's height.
      float turfTall = clamp((pile - 0.12) / 0.42, 0.0, 1.0) * turfEdge;
      ${pile ? 'if (turfCover < 0.5 || turfTall < vTurfLayer) discard;' : ''}
      vec3 turf = mix(vec3(0.14, 0.3, 0.05), vec3(0.3, 0.52, 0.1), mottle * 0.8 + pile * 0.2);
      // Deep in the pile it is darker; the tips that stand proud are paler.
      turf *= 0.74 + 0.36 * ${pile ? 'vTurfLayer' : 'turfTall * 0.3'};
      // A coarser grain that still shows from where the blades no longer do.
      float turfGrain = (turfNoise(turfAt * 26.0) - 0.5) * (1.0 - smoothstep(0.3, 1.0, turfPixel * 26.0))
        + (turfNoise(turfAt * 9.0 + 2.0) - 0.5) * 0.7;
      turf *= 1.0 + 0.22 * turfGrain;
      turf += vec3(0.3, 0.38, 0.16) * 0.1 * smoothstep(0.55, 1.0, vTurfLayer) * turfNoise(turfAt * 90.0) * turfSeen.y;
      // Where no grass grows: packed earth up on the island's flat top, and
      // sand on the slope from there down to the sea. The sand is pale and
      // dry high up, dark and wet where the waves reach, and damp all over
      // in the rain. It has a fine grain, and faint ripples that run along
      // the shore.
      float sandy = 1.0 - smoothstep(1.85, 2.18, vTurfWorld.y);
      sandWet = max(1.0 - smoothstep(0.03, 0.55, vTurfWorld.y), 0.5 * uWet) * sandy;
      float sandGrain = (turfNoise(turfAt * 150.0) - 0.5) * turfSeen.x
        + (turfNoise(turfAt * 40.0 + 5.0) - 0.5) * 0.8 * turfSeen.y
        + (turfNoise(turfAt * 5.0 + 1.0) - 0.5) * 0.5;
      float sandRipple = sin(vTurfWorld.y * 30.0 + turfNoise(turfAt * 1.3) * 6.0);
      // Warmer than sand is by day: the evening's light is blue and would
      // turn a true sand colour grey.
      vec3 sand = mix(vec3(1.0, 0.62, 0.25), vec3(0.44, 0.27, 0.115), sandWet);
      sand *= 1.0 + 0.2 * sandGrain + 0.05 * sandRipple * (1.0 - sandWet);
      vec3 earth = vec3(0.26, 0.18, 0.1) * (1.0 + 0.25 * sandGrain);
      vec3 bare = mix(diffuseColor.rgb, mix(earth, sand, sandy), uTurfShown);
      diffuseColor.rgb = mix(bare, turf, turfAmount);
      `
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `
      #include <roughnessmap_fragment>
      // Wet sand holds the sky's light, but not evenly: where a film of
      // water lies on it, it is nearly a mirror; where the grains stand
      // clear of the water, it is dull. So the wetness comes in patches a
      // stride across, and in small pools between the ripples.
      float sandPool = turfNoise(turfAt * 2.6 + 2.0) * 0.55 + turfNoise(turfAt * 17.0 + 4.0) * 0.45;
      roughnessFactor = mix(roughnessFactor, mix(0.26, 0.85, smoothstep(0.3, 0.7, sandPool)), sandWet * (1.0 - turfAmount));
      `
      )
      .replace(
        '#include <normal_fragment_begin>',
        /* glsl */ `
      #include <normal_fragment_begin>
      // The pile tilts the surface a little, so light rakes across it.
      normal = normalize(normal - (viewMatrix * vec4(turfSlope.x, 0.0, turfSlope.y, 0.0)).xyz * 0.8 * turfAmount);
      // The ground is drawn in flat facets, which wet sand shows up: each
      // triangle catches the moon whole, like a tile. So the sand takes the
      // slope's own rounded facing instead, and the moon lies on it as one
      // soft path. The grains then scatter that a little, as a fine glitter.
      float sandBare = sandy * (1.0 - turfAmount) * uTurfShown;
      normal = normalize(mix(normal, normalize(vTurfNormal), sandBare));
      // Sand is not flat at any size: it lies in ripples a hand or two
      // across and in lumps a finger across, and those break the moon's
      // light into a ragged, streaked patch through which the sand still
      // shows, with a glitter of single grains close to.
      vec2 lump = (vec2(turfNoise(turfAt * 11.0 + 17.0), turfNoise(turfAt * 11.0 + 31.0)) - 0.5) * 0.5
        + (vec2(turfNoise(turfAt * 46.0 + 3.0), turfNoise(turfAt * 46.0 + 9.0)) - 0.5) * 0.45 * turfSeen.y
        + (vec2(turfNoise(turfAt * 230.0), turfNoise(turfAt * 230.0 + 7.0)) - 0.5) * 0.5 * turfSeen.x;
      // The ripples run along the shore, so they tilt the sand up and down the slope.
      float rippleTilt = cos(vTurfWorld.y * 30.0 + turfNoise(turfAt * 1.3) * 6.0) * 0.22;
      vec2 downhill = normalize(turfAt + 0.001);
      lump += downhill * rippleTilt;
      normal = normalize(normal + (viewMatrix * vec4(lump.x, 0.0, lump.y, 0.0)).xyz * sandWet * sandBare);
      `
      );
  };
  material.customProgramCacheKey = () =>
    pile ? 'rain-turf-pile-v8' : 'rain-turf-ground-v8';
  return material;
}

/** The lawn's materials and the map of where it grows. */
export function createLawn(color: string) {
  const cover = coverMap();
  return {
    cover,
    ground: lawnMaterial(color, cover, false),
    pile: lawnMaterial(color, cover, true),
  };
}
