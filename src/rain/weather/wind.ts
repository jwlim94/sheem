import { Vector2 } from 'three';

/**
 * The wind as metres per second along +X (east) and +Z (south), shared by
 * everything it moves: the rain leans with it and the grass bends with it.
 */
export const windUniform = { value: new Vector2() };

/** Speed of the strongest wind the panel can ask for, metres per second. */
export const WIND_MAX = Math.hypot(3.2, 1.1);

/** The wind comes from the east with the clouds, a little out of the south. */
export function setWind(strength: number) {
  windUniform.value.set(-3.2 * strength, -1.1 * strength);
}
