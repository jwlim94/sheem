// GLSL for the sky's colour in a given direction. The sky dome draws it and
// the sea reflects it, so both include this one function.
export const SKY_GLSL = /* glsl */ `
uniform float uPhase;
uniform float uClouds;
uniform float uClock;
uniform float uTwinkle;
uniform vec3 uSunDir;
uniform vec3 uMoonDir;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash12(i), hash12(i + vec2(1.0, 0.0)), f.x),
    mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
float fbm(vec2 p) {
  float a = 0.5;
  float s = 0.0;
  for (int i = 0; i < 5; i++) {
    s += a * vnoise(p);
    p = p * 2.03 + vec2(17.1, 9.2);
    a *= 0.5;
  }
  return s;
}

// Where the Milky Way lies: a band along a great circle, 0 to 1.
const vec3 GALAXY_POLE = vec3(0.7, 0.2, -0.686);
float galaxyBand(vec3 dir) {
  float off = dot(dir, GALAXY_POLE) / 0.2;
  return exp(-off * off);
}

// One layer of stars: a 3D grid cut by the sky's sphere, a star in some
// cells. Each star has its own brightness, colour and flicker.
vec3 starLayer(vec3 dir, float scale, float density, float size) {
  vec3 p = dir * scale;
  vec3 id = floor(p);
  vec3 f = fract(p) - 0.5;
  float h = hash13(id);
  vec3 offset = vec3(hash13(id + 3.1), hash13(id + 7.7), hash13(id + 11.3)) - 0.5;
  float d = length(f - offset * 0.5);

  // Most stars are faint; a few are bright.
  float mag = pow(hash13(id + 5.0), 4.0);
  // A sharp core, and a soft glow around the brighter ones. The glow fades
  // out before the cell's edge, which would otherwise cut it off.
  float core = exp(-d * d / (size * size));
  float glow = exp(-d / (size * 2.2)) * mag * 0.22 * smoothstep(0.24, 0.06, d);

  // Star colours by temperature: orange, warm white, white, blue-white.
  float t = hash13(id + 17.0);
  vec3 tint = t < 0.14 ? vec3(1.0, 0.7, 0.48)
    : t < 0.42 ? vec3(1.0, 0.92, 0.78)
    : t < 0.8 ? vec3(0.95, 0.97, 1.0)
    : vec3(0.7, 0.8, 1.0);

  // The air makes stars flicker, more the lower they are, and dims and
  // reddens them toward the horizon. uTwinkle scales how much (1 = default).
  float low = 1.0 - smoothstep(0.05, 0.6, dir.y);
  float flicker = sin(uClock * (3.0 + h * 6.0) + h * 40.0) * sin(uClock * (0.9 + h * 2.3) + h * 17.0);
  float twinkle = max(0.0, 1.0 + flicker * mix(0.25, 0.65, low) * uTwinkle);
  tint = mix(tint, tint * vec3(1.0, 0.82, 0.62), low * 0.7);

  return tint * step(1.0 - density, h) * (core + glow) * (0.22 + 0.78 * mag) * twinkle;
}

vec3 starField(vec3 dir) {
  float band = galaxyBand(dir);
  // A few larger stars, and a field of small ones that thickens along the
  // Milky Way.
  vec3 stars = starLayer(dir, 110.0, 0.012, 0.1) * 1.5 +
    starLayer(dir, 230.0, 0.005 + 0.012 * band, 0.13) * 0.9;
  // The Milky Way's own faint light, broken up by darker lanes.
  float dust = vnoise(dir.xz * 5.0 + dir.y * 3.0) * 0.6 + vnoise(dir.zy * 13.0 + dir.x * 7.0) * 0.4;
  stars += vec3(0.42, 0.47, 0.68) * band * smoothstep(0.25, 0.75, dust) * 0.035;
  return stars;
}

// How strong the afterglow is, and how far toward the west a direction lies.
float afterglow() {
  return pow(1.0 - uPhase, 1.3) + 0.05;
}
float westward(vec3 dir) {
  float toSun = dot(normalize(dir.xz + 1e-5), normalize(uSunDir.xz));
  return pow(max(0.5 + 0.5 * toSun, 0.0), 4.0);
}

// Clouds on a flat layer overhead, drifting slowly: 0 clear, 1 covered.
float cloudCover(vec3 dir) {
  float h = max(dir.y, 0.0);
  vec2 uv = dir.xz / (h + 0.12) * 0.9 + vec2(uClock * 0.006, uClock * 0.002);
  float edge = 0.74 - uClouds * 0.36;
  return smoothstep(edge, edge + 0.16, fbm(uv)) * smoothstep(0.01, 0.12, h);
}

// How much of a star's light gets through: none at dusk, near the horizon or
// in the afterglow.
float starVisibility(vec3 dir) {
  return smoothstep(0.2, 0.8, uPhase) * smoothstep(0.02, 0.2, max(dir.y, 0.0)) *
    (1.0 - westward(dir) * afterglow());
}

// detail = 0.0 skips the stars (for reflections, where they would only flicker).
vec3 skyColor(vec3 dir, float detail) {
  float h = max(dir.y, 0.0);
  vec3 zenith = mix(vec3(0.13, 0.22, 0.42), vec3(0.01, 0.017, 0.045), uPhase);
  vec3 horizon = mix(vec3(0.4, 0.38, 0.48), vec3(0.03, 0.05, 0.095), uPhase);
  vec3 col = mix(horizon, zenith, pow(h, 0.5));

  // The afterglow, strongest low in the west.
  float west = westward(dir);
  float glowAmt = afterglow();
  vec3 orange = vec3(1.0, 0.36, 0.08);
  vec3 pink = vec3(0.75, 0.22, 0.34);
  vec3 glow = west * (orange * exp(-h * 9.0) * 1.0 + pink * exp(-h * 3.2) * 0.32);
  col += glow * glowAmt;

  float sunDot = max(dot(dir, uSunDir), 0.0);
  float sunUp = smoothstep(-0.03, 0.02, uSunDir.y);
  col += vec3(1.0, 0.75, 0.45) * (smoothstep(0.9993, 0.9997, sunDot) * 4.0 + pow(sunDot, 60.0) * 0.5) * sunUp;

  float cover = cloudCover(dir);

  float moonDot = max(dot(dir, uMoonDir), 0.0);
  float moonVis = 0.25 + 0.75 * smoothstep(0.05, 0.7, uPhase);

  if (detail > 0.5) {
    col += starField(dir) * starVisibility(dir) * (1.0 - cover) * 2.6;
  }

  // The moon and its halo.
  vec3 moonCol = vec3(1.0, 0.96, 0.86);
  float disc = smoothstep(0.99984, 0.99988, moonDot);
  float halo = pow(moonDot, 1500.0) * 0.45 + pow(moonDot, 80.0) * 0.1;
  col += moonCol * (disc * 1.6 * (1.0 - cover * 0.8) + halo) * moonVis;

  // Clouds take the afterglow from below in the west and a little moonlight.
  vec3 cloudCol = zenith * 0.9 + horizon * 0.35;
  cloudCol += glow * glowAmt * 0.9 + (orange * 0.3 + pink * 0.3) * west * glowAmt * exp(-h * 2.0);
  cloudCol += moonCol * pow(moonDot, 12.0) * 0.18 * moonVis;
  col = mix(col, cloudCol, cover * 0.88);
  return col;
}
`;
