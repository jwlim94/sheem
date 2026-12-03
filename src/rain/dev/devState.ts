import { Vector3 } from 'three';

// Frame-rate state shared between the scene and the developer panel. It is
// read and written in render loops, so it lives outside React.
export const devState = {
  player: new Vector3(0, 0, 5),
  pointer: new Vector3(),
  calls: 0,
  triangles: 0,
};

/** Developer tools are on in `npm run dev`, and with ?dev on a deployed build. */
export const DEV_TOOLS =
  import.meta.env.DEV || new URLSearchParams(location.search).has('dev');

export const fmt = (v: Vector3) =>
  `${v.x.toFixed(1)}, ${v.y.toFixed(1)}, ${v.z.toFixed(1)}`;
