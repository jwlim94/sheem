import { Canvas } from '@react-three/fiber';

// The rain world that owns "/" (docs/rain-world.md). For now it is only the
// dusk backdrop the zones will be built into; the earlier meadow and
// prototypes live under /legacy.
const DUSK = '#1c2a3a';

export default function RainWorld() {
  return (
    <div style={{ position: 'fixed', inset: 0, background: DUSK }}>
      <Canvas camera={{ position: [0, 3, 10], fov: 50 }}>
        <color attach="background" args={[DUSK]} />
        <fog attach="fog" args={[DUSK, 12, 60]} />
        <hemisphereLight args={['#6f8fb0', '#1a2420', 1.2]} />
        <mesh rotation-x={-Math.PI / 2}>
          <planeGeometry args={[300, 300]} />
          <meshStandardMaterial color="#2c4436" />
        </mesh>
      </Canvas>
    </div>
  );
}
