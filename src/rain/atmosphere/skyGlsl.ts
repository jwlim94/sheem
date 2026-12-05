// GLSL for the sky's colour in a given direction. The sky dome draws it and
// the sea reflects it, so both include this one function.
export const SKY_GLSL = /* glsl */ `
uniform float uPhase;
uniform float uClouds;
uniform float uClock;
uniform float uTwinkle;
uniform float uGalaxy;
uniform float uWisps;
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

// The Milky Way: a band along a great circle. Its pole points at the moon,
// so the band keeps a quarter of the sky away from it: it rises in the
// south-south-west, where the bright core stands about 35 degrees up, passes
// high in the west and comes down in the north.
const vec3 GALAXY_POLE = vec3(0.893, 0.331, 0.305);
const vec3 GALAXY_CORE = vec3(-0.447, 0.574, 0.686);
// x: how close to the band's midline (0 to 1), y: how close to the core.
vec2 galaxyShape(vec3 dir) {
  float core = exp(-(1.0 - dot(dir, GALAXY_CORE)) * 2.4);
  float off = dot(dir, GALAXY_POLE) / mix(0.13, 0.27, core);
  return vec2(exp(-off * off), core);
}
float galaxyBand(vec3 dir) {
  return galaxyShape(dir).x;
}

// The Milky Way's own light: a warm core, blue arms, mottled like cloud and
// split by dark lanes of dust along the middle.
vec3 milkyWay(vec3 dir) {
  vec2 shape = galaxyShape(dir);
  float lat = dot(dir, GALAXY_POLE);
  vec3 side = normalize(cross(GALAXY_POLE, GALAXY_CORE));
  float lon = atan(dot(dir, side), dot(dir, GALAXY_CORE));
  vec2 g = vec2(lon, lat) * 5.0;
  float warp = fbm(g * 0.7 + 3.7);
  float clumps = fbm(g * 1.5 + warp * 1.2);
  float dust = fbm(vec2(lon * 5.0, lat * 11.0) + warp * 2.0 + 11.0);
  float lanes = smoothstep(0.42, 0.62, dust) * exp(-lat * lat / 0.012) * (0.45 + 0.55 * shape.y);
  // The mottling never drops to nothing, so the band stays in one piece.
  float light = shape.x * (0.4 + 0.95 * shape.y) * (0.65 + 1.7 * clumps * clumps);
  light *= 1.0 - 0.88 * lanes;
  vec3 tone = mix(vec3(0.34, 0.46, 0.85), vec3(1.0, 0.8, 0.62), shape.y * shape.x);
  // A few rose-coloured clouds of gas near the core.
  tone += vec3(0.5, 0.1, 0.25) * smoothstep(0.62, 0.8, fbm(g * 2.3 + 21.0)) * shape.y * 0.4;
  return tone * light * 0.03;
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
  vec2 shape = galaxyShape(dir);
  // A few larger stars, and a field of small ones that thickens along the
  // Milky Way.
  vec3 stars = starLayer(dir, 110.0, 0.012, 0.1) * 1.5 +
    starLayer(dir, 230.0, 0.005 + 0.012 * shape.x, 0.13) * 0.9;
  if (uGalaxy > 0.0) {
    // The Milky Way: its glow, and the grain of countless faint stars in it.
    float thick = shape.x * (0.35 + 0.65 * shape.y) * min(uGalaxy, 1.0);
    stars += starLayer(dir, 480.0, 0.07 * thick, 0.16) * 0.45;
    stars += milkyWay(dir) * uGalaxy;
  }
  return stars;
}

// How strong the afterglow is, and how far toward the west a direction lies.
float afterglow() {
  return pow(1.0 - uPhase, 2.2) + 0.008;
}
float westward(vec3 dir) {
  float toSun = dot(normalize(dir.xz + 1e-5), normalize(uSunDir.xz));
  return pow(max(0.5 + 0.5 * toSun, 0.0), 4.0);
}

// The cloud layer's pattern. Each finer level of detail drifts a little
// differently from the one above it, so a cloud does not slide across the
// sky as a fixed shape: its edges slowly billow, thin out and re-form.
float cloudNoise(vec2 p) {
  float a = 0.5;
  float s = 0.0;
  for (int i = 0; i < 5; i++) {
    s += a * vnoise(p + uClock * vec2(0.01, -0.007) * float(i));
    p = p * 2.03 + vec2(17.1, 9.2);
    a *= 0.5;
  }
  return s;
}

// Clouds on a flat layer overhead, drifting slowly: 0 clear, 1 covered.
float cloudCover(vec3 dir) {
  float h = max(dir.y, 0.0);
  vec2 uv = dir.xz / (h + 0.12) * 0.9 + vec2(uClock * 0.006, uClock * 0.002);
  float edge = 0.74 - uClouds * 0.36;
  return smoothstep(edge, edge + 0.16, cloudNoise(uv)) * smoothstep(0.01, 0.12, h);
}

// How much of a star's light gets through: none at dusk, near the horizon or
// in the afterglow.
float starVisibility(vec3 dir) {
  return smoothstep(0.2, 0.8, uPhase) * smoothstep(0.02, 0.2, max(dir.y, 0.0)) *
    (1.0 - westward(dir) * afterglow());
}

// Thin, high streaks of cloud that still catch the light after the low
// clouds have gone dark.
float wisps(vec3 dir) {
  float h = max(dir.y, 0.0);
  vec2 uv = dir.xz / (h + 0.3);
  uv = vec2(uv.x * 0.8 + uv.y * 0.6, (uv.y * 0.8 - uv.x * 0.6) * 3.2) + vec2(uClock * 0.003, 0.0);
  float warp = fbm(uv * 0.6 + 5.0);
  float n = fbm(uv * 1.3 + warp * 1.8);
  float ridge = 1.0 - abs(2.0 * n - 1.0);
  float sheet = smoothstep(0.35, 0.7, fbm(uv * 0.35 + 9.0));
  return pow(ridge, 5.0) * sheet * smoothstep(0.0, 0.1, h);
}

// The moon's face. rgb: its brightness across the globe, a: 1 inside the disc.
const float MOON_RADIUS = 0.025;
vec4 moonSurface(vec3 dir) {
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), uMoonDir));
  vec3 up = cross(uMoonDir, right);
  vec2 p = vec2(dot(dir, right), dot(dir, up)) / MOON_RADIUS;
  float r = length(p);
  if (r > 1.05 || dot(dir, uMoonDir) < 0.0) return vec4(0.0);
  // The point on the globe that this direction looks at.
  vec3 n = vec3(p, sqrt(max(1.0 - r * r, 0.0)));
  // The seas: broad dark plains. Then finer mottling and one bright crater
  // with its splash of rays.
  float seas = smoothstep(0.4, 0.66, fbm(n.xy * 2.1 + vec2(3.1, 1.7)));
  float face = mix(1.0, 0.55, seas);
  face *= 0.93 + 0.14 * fbm(n.xy * 8.0 + 7.0);
  vec2 c = n.xy - vec2(0.12, -0.66);
  face += 0.22 * exp(-dot(c, c) * 70.0) + 0.07 * exp(-dot(c, c) * 9.0);
  // Slightly darker toward the edge.
  face *= 0.82 + 0.18 * n.z;
  // A full moon, as one rising opposite the sunset is.
  return vec4(vec3(face), smoothstep(1.0, 0.95, r));
}

// detail = 0.0 skips the stars and the high streaks (for reflections, where
// they would only flicker).
vec3 skyColor(vec3 dir, float detail) {
  float h = max(dir.y, 0.0);
  // Three bands: the horizon, a band of clear blue above it, and the dark
  // overhead. At night the blue band is what keeps the sky from going grey.
  vec3 zenith = mix(vec3(0.13, 0.22, 0.42), vec3(0.0008, 0.003, 0.014), uPhase);
  vec3 mid = mix(vec3(0.24, 0.3, 0.5), vec3(0.002, 0.012, 0.06), uPhase);
  vec3 horizon = mix(vec3(0.4, 0.38, 0.48), vec3(0.006, 0.024, 0.075), uPhase);
  vec3 col = mix(horizon, mid, smoothstep(0.0, 0.22, h));
  col = mix(col, zenith, smoothstep(0.12, 0.85, h));

  // The afterglow in the west, in layers from the horizon up: a thin strip
  // of orange, pale gold, a band of blue-green, then rose. The strip outlasts
  // the rest, into the blue hour.
  float toSun = dot(normalize(dir.xz + 1e-5), normalize(uSunDir.xz));
  float wide = pow(max(0.5 + 0.5 * toSun, 0.0), 1.6);
  float west = westward(dir);
  float glowAmt = afterglow();
  float stripAmt = (pow(1.0 - uPhase, 0.55) + 0.03) * mix(0.35, 1.0, smoothstep(0.3, 0.8, uPhase));
  vec3 orange = vec3(1.0, 0.36, 0.08);
  vec3 pink = vec3(0.75, 0.22, 0.34);
  vec3 strip = wide * stripAmt * (
    vec3(1.0, 0.36, 0.02) * exp(-h * 45.0) * 0.75 +
    vec3(0.8, 0.4, 0.15) * exp(-h * 16.0) * 0.06 +
    vec3(0.04, 0.2, 0.28) * exp(-pow((h - 0.1) / 0.08, 2.0)) * 0.08
  );
  vec3 glow = west * (orange * exp(-h * 9.0) * 1.0 + pink * exp(-h * 3.2) * 0.32) * glowAmt;
  col += glow + strip;

  float sunDot = max(dot(dir, uSunDir), 0.0);
  float sunUp = smoothstep(-0.03, 0.02, uSunDir.y);
  col += vec3(1.0, 0.75, 0.45) * (smoothstep(0.9993, 0.9997, sunDot) * 4.0 + pow(sunDot, 60.0) * 0.5) * sunUp;

  float cover = cloudCover(dir);

  float moonDot = max(dot(dir, uMoonDir), 0.0);
  float moonVis = 0.25 + 0.75 * smoothstep(0.05, 0.7, uPhase);

  if (detail > 0.5) {
    float streaks = uWisps > 0.0 ? wisps(dir) * uWisps : 0.0;
    col += starField(dir) * starVisibility(dir) * (1.0 - cover) * (1.0 - streaks * 0.6) * 2.6;
    // The streaks are lit from below the horizon: brightest toward the
    // west, silver-blue higher up, warm where they dip into the afterglow.
    vec3 streakCol = mix(vec3(0.3, 0.46, 0.72), vec3(0.95, 0.6, 0.38), exp(-h * 7.0) * wide);
    col += streakCol * streaks * (0.05 + 0.5 * wide) * (0.12 + stripAmt);
  }

  // The moon: a lit globe with its dark seas, not a flat disc. Cloud in
  // front of it blurs it into a glow instead of showing a sharp circle.
  vec3 moonCol = vec3(1.0, 0.96, 0.86);
  vec4 moon = moonSurface(dir);
  float through = pow(1.0 - cover, 2.5);
  float halo = pow(moonDot, 1500.0) * 0.2 + pow(moonDot, 80.0) * 0.1;
  col = mix(col, moonCol * moon.rgb * 0.8, moon.a * through * moonVis);
  col += moonCol * halo * moonVis;

  // The low clouds. Early on they take the afterglow; by the blue hour they
  // are dark shapes against the sky, lit only from below in the west and by
  // the moon.
  vec3 lit = zenith * 0.9 + horizon * 0.35;
  vec3 dark = mid * 0.55 + zenith * 0.3;
  vec3 cloudCol = mix(lit, dark, smoothstep(0.3, 0.9, uPhase));
  cloudCol += glow * 0.9 + (orange * 0.3 + pink * 0.3) * west * glowAmt * exp(-h * 2.0);
  cloudCol += strip * 0.35;
  // Moonlit cloud is blue-silver in the blue hour, not white; only the cloud
  // right over the moon glows with the moon's own colour.
  vec3 moonlit = vec3(0.56, 0.7, 1.0);
  cloudCol += moonlit * (pow(moonDot, 12.0) * 0.15 + pow(moonDot, 3.0) * 0.03) * moonVis;
  cloudCol += mix(moonlit, moonCol, 0.6) * (pow(moonDot, 2500.0) * 0.5 + pow(moonDot, 300.0) * 0.2) * moonVis;
  col = mix(col, cloudCol, cover * 0.9);
  return col;
}
`;
