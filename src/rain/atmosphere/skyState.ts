import { Color, Vector3 } from 'three';

// The state of the sky, shared by the sky dome, the sea that reflects it and
// the scene's lights (docs/rain-world.md). West (-X) is where the sun went
// down; the moon rises in the east (+X).
//
// `phase` runs from 0 (the sun on the horizon) to 1 (night).

export const ATMOSPHERE_DEFAULTS = {
  phase: 0.85,
  clouds: 0.5,
  haze: 0.015,
  /** How much the stars flicker; 1 is the tuned amount, 0 is steady. */
  twinkle: 1,
  /** Strength of the Milky Way; 0 removes it. */
  galaxy: 1,
  /** High streaks of cloud, 0 to 1. */
  wisps: 0.5,
  /** Rain, 0 = dry to 1 = a downpour. */
  rain: 0.45,
  /** How hard the wind pushes the rain sideways, 0 to 1. */
  wind: 0.25,
};

/**
 * What the rain does to the rest of the sky. Light rain leaves it as it is,
 * moon and stars showing; from moderate rain up the clouds close in and the
 * air thickens.
 */
export function weather(clouds: number, haze: number, rain: number) {
  const t = Math.min(1, Math.max(0, (rain - 0.4) / 0.6));
  const closing = t * t * (3 - 2 * t);
  return {
    clouds: clouds + Math.max(0, 0.95 - clouds) * closing,
    haze: haze * (1 + rain),
  };
}

const RAD = Math.PI / 180;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** One set of uniforms, referenced by every material that draws the sky. */
export const skyUniforms = {
  uPhase: { value: ATMOSPHERE_DEFAULTS.phase },
  uClouds: { value: ATMOSPHERE_DEFAULTS.clouds },
  uClock: { value: 0 },
  uTwinkle: { value: ATMOSPHERE_DEFAULTS.twinkle },
  uGalaxy: { value: ATMOSPHERE_DEFAULTS.galaxy },
  uWisps: { value: ATMOSPHERE_DEFAULTS.wisps },
  uRain: { value: ATMOSPHERE_DEFAULTS.rain },
  uSunDir: { value: new Vector3() },
  uMoonDir: { value: new Vector3() },
};

/** The sky's details that only the dome draws. */
export function setSkyDetail(twinkle: number, galaxy: number, wisps: number) {
  skyUniforms.uTwinkle.value = twinkle;
  skyUniforms.uGalaxy.value = galaxy;
  skyUniforms.uWisps.value = wisps;
}

export function setAtmosphere(phase: number, clouds: number) {
  skyUniforms.uPhase.value = phase;
  skyUniforms.uClouds.value = clouds;
  const sun = mix(3, -13, phase) * RAD;
  skyUniforms.uSunDir.value
    .set(-Math.cos(sun), Math.sin(sun), 0.18)
    .normalize();
  const moon = mix(11, 22, phase) * RAD;
  skyUniforms.uMoonDir.value
    .set(Math.cos(moon), Math.sin(moon), 0.32)
    .normalize();
}
setAtmosphere(ATMOSPHERE_DEFAULTS.phase, ATMOSPHERE_DEFAULTS.clouds);

// The same colours the shader uses, for the lights and the fog.
const ZENITH = [new Color(0.13, 0.22, 0.42), new Color(0.01, 0.017, 0.045)];
const HORIZON = [new Color(0.4, 0.38, 0.48), new Color(0.006, 0.024, 0.075)];

export interface Lighting {
  horizon: Color;
  sky: Color;
  ground: Color;
  ambient: number;
  sunColor: Color;
  sun: number;
  moon: number;
}

export function lighting(phase: number): Lighting {
  return {
    horizon: HORIZON[0].clone().lerp(HORIZON[1], phase),
    sky: ZENITH[0].clone().lerp(ZENITH[1], phase).multiplyScalar(3.2),
    ground: new Color(0.16, 0.15, 0.14).multiplyScalar(mix(1, 0.4, phase)),
    ambient: mix(2.6, 2.4, phase),
    sunColor: new Color(1, 0.55, 0.3),
    sun: mix(1.6, 0, Math.min(1, phase * 1.6)),
    moon: mix(0.05, 0.55, phase),
  };
}
