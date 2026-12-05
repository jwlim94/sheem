/**
 * How wet things out in the rain are, 0 dry to 1 soaked. It follows the
 * rain slowly: half a minute of rain soaks a leaf, and it takes a few
 * minutes to dry. Shared by everything that shows it.
 */
export const wetUniform = { value: -1 };

/** Moves the wetness on by `dt` seconds of rain of the given strength. */
export function stepWet(rain: number, dt: number) {
  // Any rain worth the name soaks in the end; a drizzle a little less.
  const target = rain > 0.02 ? Math.min(1, 0.55 + rain) : 0;
  // The first time, things are as wet as the weather they open in.
  if (wetUniform.value < 0) wetUniform.value = target;
  const seconds = target > wetUniform.value ? 25 : 120;
  wetUniform.value +=
    (target - wetUniform.value) * (1 - Math.exp(-Math.min(dt, 0.1) / seconds));
}
