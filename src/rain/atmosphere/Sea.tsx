import { useEffect, useMemo } from 'react';
import {
  ClampToEdgeWrapping,
  DataTexture,
  LinearFilter,
  RedFormat,
  ShaderMaterial,
  UnsignedByteType,
} from 'three';
import { groundHeight } from '../layout';
import { skyUniforms } from './skyState';
import { SKY_GLSL } from './skyGlsl';

/** Side of the square the depth map covers, metres, centred on the island. */
const DEPTH_SPAN = 120;
const DEPTH_MAX = 4;

/** How deep the water is around the island, for the shallows and the foam. */
function depthMap() {
  const n = 256;
  const data = new Uint8Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = ((i + 0.5) / n - 0.5) * DEPTH_SPAN;
      const z = ((j + 0.5) / n - 0.5) * DEPTH_SPAN;
      const depth = Math.min(DEPTH_MAX, Math.max(0, -groundHeight(x, z)));
      data[j * n + i] = Math.round((depth / DEPTH_MAX) * 255);
    }
  }
  const t = new DataTexture(data, n, n, RedFormat, UnsignedByteType);
  t.magFilter = t.minFilter = LinearFilter;
  t.wrapS = t.wrapT = ClampToEdgeWrapping;
  t.needsUpdate = true;
  return t;
}

/** The sea to the horizon. It reflects the same sky the dome draws. */
export function Sea() {
  const { material, depth } = useMemo(() => {
    const depth = depthMap();
    const material = new ShaderMaterial({
      uniforms: { ...skyUniforms, uDepth: { value: depth } },
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        varying vec3 vWorld;
        void main() {
          vec4 w = modelMatrix * vec4(position, 1.0);
          vWorld = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }
      `,
      fragmentShader: /* glsl */ `
        ${SKY_GLSL}
        uniform sampler2D uDepth;
        uniform float uRain;
        varying vec3 vWorld;

        // Slope of the swell: a few sine waves crossing each other.
        vec2 swell(vec2 p, float t) {
          vec2 g = vec2(0.0);
          vec2 d;
          d = normalize(vec2(1.0, 0.3));  g += d * 0.10 * 0.25 * cos(0.25 * dot(d, p) + 0.6 * t);
          d = normalize(vec2(-0.6, 1.0)); g += d * 0.06 * 0.42 * cos(0.42 * dot(d, p) + 0.8 * t);
          d = normalize(vec2(0.3, -1.0)); g += d * 0.035 * 0.9 * cos(0.9 * dot(d, p) + 1.3 * t);
          d = normalize(vec2(1.0, 1.0));  g += d * 0.02 * 1.7 * cos(1.7 * dot(d, p) + 1.9 * t);
          d = normalize(vec2(-1.0, 0.4)); g += d * 0.012 * 3.1 * cos(3.1 * dot(d, p) + 2.6 * t);
          return g;
        }

        // Rings where raindrops land: each cell of a grid has a drop now and
        // then, at a new spot each time, and its ring spreads and fades.
        // xy: the slope the ring adds to the water, z: how bright its crest is.
        vec3 rings(vec2 p, float cell, float seed) {
          vec2 q = p / cell;
          vec2 id = floor(q);
          vec2 f = fract(q);
          float h = hash12(id + seed);
          float turn = uClock / (0.8 + 0.7 * h) + h * 10.0;
          float round = floor(turn);
          float age = fract(turn);
          // Heavier rain: more of the cells have a drop this time round.
          float falls = step(hash12(id + round * 0.91 + seed + 11.0), uRain * 1.3);
          vec2 centre = 0.3 + 0.4 * vec2(
            hash12(id + round * 1.7 + seed + 3.0),
            hash12(id + round * 2.3 + seed + 7.0)
          );
          vec2 off = f - centre;
          float d = length(off);
          float x = (d - age * 0.28) / 0.04;
          float crest = exp(-x * x) * (1.0 - age) * (1.0 - age) * falls;
          return vec3(off / (d + 1e-4) * -2.0 * x * crest, crest);
        }

        void main() {
          vec3 toEye = cameraPosition - vWorld;
          float dist = length(toEye);
          vec3 view = -toEye / dist;

          vec2 p = vWorld.xz;
          vec2 g = swell(p, uClock);
          // Fine ripples, fading with distance so the far sea does not shimmer.
          float e = 0.08;
          float n0 = vnoise(p * 2.2 + uClock * vec2(0.25, 0.18));
          g += vec2(
            vnoise(p * 2.2 + vec2(e, 0.0) + uClock * vec2(0.25, 0.18)) - n0,
            vnoise(p * 2.2 + vec2(0.0, e) + uClock * vec2(0.25, 0.18)) - n0
          ) / e * 0.035;
          g *= 1.0 / (1.0 + dist * 0.015) + 0.12;
          // Rain on the water, close enough to make out.
          vec3 drops = (rings(p, 0.9, 0.0) + rings(p + 4.7, 1.4, 31.0)) * smoothstep(55.0, 12.0, dist);
          g += drops.xy * 0.22;
          vec3 normal = normalize(vec3(-g.x, 1.0, -g.y));

          float depth = texture2D(uDepth, p / ${DEPTH_SPAN.toFixed(1)} + 0.5).r * ${DEPTH_MAX.toFixed(1)};

          float light = mix(1.0, 0.22, uPhase);
          vec3 deep = vec3(0.012, 0.06, 0.09) * light;
          vec3 shallow = vec3(0.06, 0.22, 0.24) * light;
          vec3 body = mix(shallow, deep, smoothstep(0.0, 2.0, depth));

          vec3 refl = reflect(view, normal);
          refl.y = abs(refl.y);
          vec3 sky = skyColor(refl, 0.0);
          float fresnel = 0.03 + 0.97 * pow(1.0 - max(dot(normal, -view), 0.0), 5.0);
          vec3 col = mix(body, sky, fresnel);

          // Glitter under the low sun.
          float sunUp = smoothstep(-0.2, 0.02, uSunDir.y);
          col += vec3(1.0, 0.55, 0.25) * pow(max(dot(refl, normalize(uSunDir + vec3(0.0, 0.06, 0.0))), 0.0), 260.0) * 1.4 * sunUp;

          col += sky * drops.z * 0.35 + vec3(0.5, 0.62, 0.85) * drops.z * 0.03;

          // Foam where the water meets the beach.
          float lap = sin(uClock * 0.7 + vnoise(p * 0.35) * 6.0) * 0.5 + 0.5;
          float foam = smoothstep(0.2 + lap * 0.12, 0.03, depth) * (0.55 + 0.45 * vnoise(p * 3.0 + uClock * 0.3));
          col = mix(col, vec3(0.85, 0.9, 0.92) * (light * 0.8 + 0.12), foam * 0.55);

          // Far away the sea becomes the horizon's own colour.
          vec3 away = normalize(vec3(view.x, 0.0, view.z));
          col = mix(col, skyColor(away, 0.0), smoothstep(350.0, 1350.0, dist));

          // The moon's path: its light broken into glints by the waves, in a
          // band from the horizon under the moon toward the viewer. Narrow far
          // away, wider and more scattered close by.
          vec2 moonWay = normalize(uMoonDir.xz);
          float across = away.x * moonWay.y - away.z * moonWay.x;
          float down = max(-view.y, 0.0);
          float width = mix(0.035, 0.2, smoothstep(0.0, 0.4, down));
          float path = exp(-across * across / (width * width)) * step(0.0, dot(away.xz, moonWay));
          path *= smoothstep(0.0, 0.012, down) * exp(-down / 0.2);
          // Glints ride the wave crests facing the moon; far away they are too
          // small to tell apart and merge into a steady sheen.
          float crest = dot(g, moonWay) * 9.0;
          float glint = smoothstep(0.35, 0.9, vnoise(p * 1.6 + uClock * vec2(0.5, 0.35)) * 0.6 +
            vnoise(p * 5.0 - uClock * vec2(0.6, 0.8)) * 0.4 + crest);
          glint = mix(glint, 0.42, smoothstep(40.0, 320.0, dist));
          float moonVis = 0.25 + 0.75 * smoothstep(0.05, 0.7, uPhase);
          float moonClear = 1.0 - 0.75 * cloudCover(uMoonDir);
          col += vec3(1.0, 0.96, 0.86) * path * glint * 0.48 * moonVis * moonClear;

          gl_FragColor = vec4(col, smoothstep(0.0, 0.16, depth));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    return { material, depth };
  }, []);
  useEffect(
    () => () => {
      material.dispose();
      depth.dispose();
    },
    [material, depth]
  );
  return (
    <mesh rotation-x={-Math.PI / 2} material={material}>
      <circleGeometry args={[1450, 96]} />
    </mesh>
  );
}
