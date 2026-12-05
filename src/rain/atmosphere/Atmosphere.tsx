import { useEffect, useMemo } from 'react';
import {
  lighting,
  setAtmosphere,
  setSkyDetail,
  skyUniforms,
  weather,
} from './skyState';
import { Sea } from './Sea';
import { Sky } from './Sky';

interface Props {
  /** 0 = the sun on the horizon, 1 = night. */
  phase: number;
  /** Cloud cover, 0 to 1. */
  clouds: number;
  /** Haze over the island; 0 turns it off. */
  haze: number;
  /** Star flicker; 1 is the tuned amount. */
  twinkle: number;
  /** Strength of the Milky Way. */
  galaxy: number;
  /** High streaks of cloud, 0 to 1. */
  wisps: number;
  /** Rain, 0 = dry to 1 = a downpour. It closes the clouds in as it grows. */
  rain: number;
  /** Flat extra light for layout work, so boxes read clearly at night. */
  workLight: boolean;
}

/** Sky, sea and the lights that follow them. */
export function Atmosphere({
  phase,
  clouds,
  haze,
  twinkle,
  galaxy,
  wisps,
  rain,
  workLight,
}: Props) {
  const sky = weather(clouds, haze, rain);
  useEffect(() => setAtmosphere(phase, sky.clouds), [phase, sky.clouds]);
  useEffect(() => {
    skyUniforms.uRain.value = rain;
  }, [rain]);
  useEffect(
    () => setSkyDetail(twinkle, galaxy, wisps),
    [twinkle, galaxy, wisps]
  );
  const l = useMemo(() => lighting(phase), [phase]);
  const sun = skyUniforms.uSunDir.value;
  const moon = skyUniforms.uMoonDir.value;
  return (
    <>
      <Sky />
      <Sea />
      {sky.haze > 0 && <fogExp2 attach="fog" args={[l.horizon, sky.haze]} />}
      <hemisphereLight args={[l.sky, l.ground, l.ambient]} />
      <directionalLight
        position={[sun.x * 100, Math.max(sun.y, 0.08) * 100, sun.z * 100]}
        color={l.sunColor}
        intensity={l.sun}
      />
      <directionalLight
        position={[moon.x * 100, moon.y * 100, moon.z * 100]}
        color="#b9c8ff"
        intensity={l.moon}
      />
      {workLight && <ambientLight intensity={1.6} />}
    </>
  );
}
