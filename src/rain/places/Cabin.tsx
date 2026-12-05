import { useEffect, useMemo } from 'react';
import {
  CanvasTexture,
  Color,
  Mesh,
  MeshStandardMaterial,
  RepeatWrapping,
  SRGBColorSpace,
} from 'three';
import { useGLTF } from '@react-three/drei';
import { baseHeight, type Placed } from '../layout';
import { EaveDrips } from './EaveDrips';

// The cabin (docs/rain-assets.md): an old countryside house under a roof
// of corrugated tin that comes far out on both long sides as eaves, on
// posts, over a bare stone floor. Nobody goes in; the place is the dry
// ground under the eaves and the water running off their edges. Modelled in
// Meshy. In the file it is 1.9 long (x), 1.05 deep (z) and 0.65 high, with
// its floor slab 0.021 thick.

const CABIN_URL = '/models/rain/cabin.glb';
/**
 * Its size against the file's. Deeper than it is long by the file's
 * measure, so the eaves are wide to stand under, and lower, so their edge
 * is not far above a head.
 */
const CABIN_SCALE: [number, number, number] = [6.6, 7.6, 9.4];
/** How thick the floor slab is in the file. */
const SLAB = 0.021;
/** How far the floor stands above the ground under the middle, metres. */
const CABIN_FLOOR = 0.06;
/** The slab's half length and half depth in the file. */
const SLAB_HALF: [number, number] = [0.91, 0.483];
/** The rooms inside the walls: length, height and depth, metres. */
const ROOM: [number, number, number] = [8.9, 2.3, 4.9];
/** The colour of the lamplight in the doorways, dimmed to sit in the dusk. */
const LAMPLIGHT = new Color('#ffd9a3').multiplyScalar(0.7);
/**
 * The roof's edge, where the water leaves it: half its length and half its
 * depth, and its height above the floor, metres.
 */
const ROOF_HALF: [number, number] = [6.28, 4.93];
const ROOF_EDGE = 2.26;
// ?eave=0 opens the world without the water off the eaves, to tell whether a
// fault in drawing comes from it.
const NO_EAVE = new URLSearchParams(location.search).get('eave') === '0';
/** How deep the footing under the slab goes, metres. */
const FOOTING = 1.8;

/**
 * A paper door lit from behind: pale paper between dark wooden bars, one
 * tile of it, to repeat along the rooms' sides. What shows in the open
 * doorways is then a shut sliding door with a lamp on inside.
 */
function paperDoorTexture() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  // Brighter toward the middle of each tile, where the lamp is nearest.
  const glow = ctx.createRadialGradient(128, 128, 20, 128, 128, 190);
  glow.addColorStop(0, '#fff3d6');
  glow.addColorStop(1, '#c9a873');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#2b2119';
  // The frame, then the thin bars: four panes across, five up.
  for (const [n, thick] of [
    [1, 18],
    [4, 6],
  ]) {
    for (let i = 0; i <= n; i++) {
      const at = Math.round((i / n) * size - thick / 2);
      ctx.fillRect(at, 0, thick, size);
    }
  }
  for (let i = 0; i <= 5; i++)
    ctx.fillRect(
      0,
      Math.round((i / 5) * size - (i % 5 ? 3 : 9)),
      size,
      i % 5 ? 6 : 18
    );
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.wrapS = t.wrapT = RepeatWrapping;
  // A leaf of the door every 1.1 m along the house, one to its height.
  t.repeat.set(ROOM[0] / 1.1, 1);
  return t;
}

/** The cabin at its place. */
export function Cabin({
  place,
  onPick,
}: {
  place: Placed;
  onPick: (place: Placed) => void;
}) {
  const { scene } = useGLTF(CABIN_URL);
  const { geometry, material, rest } = useMemo(() => {
    let found: Mesh | null = null;
    scene.traverse((child) => {
      if (!found && child instanceof Mesh) found = child;
    });
    const mesh = found as unknown as Mesh;
    const material = (mesh.material as MeshStandardMaterial).clone();
    material.roughness = 0.85;
    material.metalness = 0;
    // A little warmer than its picture, which goes very blue in the dusk.
    material.color.setRGB(1.1, 1.03, 0.92);
    mesh.geometry.computeBoundingBox();
    // How far the underside of its slab is below its own origin.
    const rest = -mesh.geometry.boundingBox!.min.y * CABIN_SCALE[1];
    return { geometry: mesh.geometry, material, rest };
  }, [scene]);
  useEffect(() => () => material.dispose(), [material]);
  const paper = useMemo(() => paperDoorTexture(), []);
  useEffect(() => () => paper.dispose(), [paper]);
  // The top of the floor, in the world.
  const floor = baseHeight(place) + CABIN_FLOOR;
  return (
    <group
      position={[place.x, floor, place.z]}
      rotation-y={(-place.facing * Math.PI) / 180}
      onClick={(e) => {
        // A drag to look around ends in a click too; ignore those.
        if (e.delta < 5) onPick(place);
      }}
    >
      <mesh
        geometry={geometry}
        material={material}
        position-y={rest - SLAB * CABIN_SCALE[1]}
        scale={CABIN_SCALE}
      />
      {/* Water off the roof's edge, the reason to stand here. */}
      {!NO_EAVE && (
        <EaveDrips
          place={place}
          half={ROOF_HALF}
          edge={ROOF_EDGE}
          base={floor}
        />
      )}
      {/* Lamplight inside. Nobody goes in, so the inside is only this: a
          warm box filling the rooms, which shows in the open doorways and
          keeps the eye from seeing straight through the house. */}
      <mesh position-y={ROOM[1] / 2 + 0.02}>
        <boxGeometry args={ROOM} />
        <meshBasicMaterial color={LAMPLIGHT} map={paper} />
      </mesh>
      {/* The island falls away to the beach under the seaward side: a
          plain stone footing carries the floor out over the slope. */}
      <mesh position-y={-FOOTING / 2 - 0.05}>
        <boxGeometry
          args={[
            SLAB_HALF[0] * 2 * CABIN_SCALE[0] - 0.06,
            FOOTING,
            SLAB_HALF[1] * 2 * CABIN_SCALE[2] - 0.06,
          ]}
        />
        <meshStandardMaterial color="#86888a" roughness={0.95} />
      </mesh>
    </group>
  );
}
useGLTF.preload(CABIN_URL);
