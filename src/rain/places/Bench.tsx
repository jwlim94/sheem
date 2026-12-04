import { useEffect, useMemo } from 'react';
import { Mesh, MeshStandardMaterial } from 'three';
import { useGLTF } from '@react-three/drei';
import { PILE_HEIGHT } from '../ground/turf';
import { baseHeight, type Placed } from '../layout';

// The bench, modelled in Meshy (docs/rain-assets.md): slats flowing from
// seat into back in one curve, painted yellow, the one strong colour of the
// world, on two dark loops of flat steel like the parasol's pole. The same
// model stands in the forest and by the sea. In the file it is 1.9 m wide,
// centred, with its back at -z and its colours in its texture.

const BENCH_URL = '/models/rain/bench-curved.glb';
/**
 * The bench's size against the file's: longer than it is scaled up, so two
 * sit with room and the seat stays low.
 */
const BENCH_SCALE: [number, number, number] = [1.32, 1.1, 1.1];
/**
 * How much of its own colour it gives back as light, so the yellow holds in
 * the blue dusk and does not go dull at night.
 */
const GLOW = 0.36;

/** The bench at its place. */
export function Bench({
  place,
  onPick,
}: {
  place: Placed;
  onPick: (place: Placed) => void;
}) {
  const { scene } = useGLTF(BENCH_URL);
  const { geometry, material, rest } = useMemo(() => {
    let found: Mesh | null = null;
    scene.traverse((child) => {
      if (!found && child instanceof Mesh) found = child;
    });
    const mesh = found as unknown as Mesh;
    const material = (mesh.material as MeshStandardMaterial).clone();
    // Wet paint: smooth enough to catch the sky and the lamps.
    material.roughness = 0.42;
    material.metalness = 0;
    material.emissiveMap = material.map;
    material.emissive.setScalar(GLOW);
    mesh.geometry.computeBoundingBox();
    // How far its feet are below its own origin.
    const rest = -mesh.geometry.boundingBox!.min.y * BENCH_SCALE[1];
    return { geometry: mesh.geometry, material, rest };
  }, [scene]);
  useEffect(() => () => material.dispose(), [material]);
  return (
    <mesh
      geometry={geometry}
      material={material}
      // It stands on the lawn's pile, not under it: the low bars of its
      // legs would otherwise be lost in the grass.
      position={[
        place.x,
        baseHeight(place) + rest + PILE_HEIGHT * 0.85,
        place.z,
      ]}
      // Turned half round, so that whoever sits on it faces the place's front.
      rotation-y={(-place.facing * Math.PI) / 180 + Math.PI}
      scale={BENCH_SCALE}
      onClick={(e) => {
        // A drag to look around ends in a click too; ignore those.
        if (e.delta < 5) onPick(place);
      }}
    />
  );
}
useGLTF.preload(BENCH_URL);
