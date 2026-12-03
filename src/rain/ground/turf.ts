import {
  ClampToEdgeWrapping,
  DataTexture,
  LinearFilter,
  MeshStandardMaterial,
  RedFormat,
  UnsignedByteType,
} from 'three';
import { MAP_SIZE } from '../layout';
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
    shader.vertexShader = /* glsl */ `
      varying vec3 vTurfWorld;
      varying float vTurfLayer;
      ${pile ? 'attribute float aLayer;' : ''}
      ${shader.vertexShader}`.replace(
      '#include <begin_vertex>',
      /* glsl */ `
      #include <begin_vertex>
      vTurfLayer = ${pile ? 'aLayer' : '0.0'};
      transformed.y += vTurfLayer * ${PILE_HEIGHT.toFixed(3)};
      vTurfWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
      `
    );
    shader.fragmentShader = /* glsl */ `
      uniform sampler2D uTurfCover;
      uniform float uTurfShown;
      varying vec3 vTurfWorld;
      varying float vTurfLayer;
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
      diffuseColor.rgb = mix(diffuseColor.rgb, turf, turfAmount);
      `
      )
      .replace(
        '#include <normal_fragment_begin>',
        /* glsl */ `
      #include <normal_fragment_begin>
      // The pile tilts the surface a little, so light rakes across it.
      normal = normalize(normal - (viewMatrix * vec4(turfSlope.x, 0.0, turfSlope.y, 0.0)).xyz * 0.8 * turfAmount);
      `
      );
  };
  material.customProgramCacheKey = () =>
    pile ? 'rain-turf-pile-v3' : 'rain-turf-ground-v3';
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
