import { Suspense, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import {
  BufferGeometry,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedMesh,
  Object3D,
  PlaneGeometry,
} from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import {
  baseHeight,
  groundHeight,
  MAP_SIZE,
  PATHS,
  PLACED,
  PLAZA,
  TRAIL,
  TREES,
  type Kind,
  type Placed,
} from './layout';
import { devState } from './dev/devState';
import { createLawn, PILE_LAYERS, turfShown } from './ground/turf';
import { Bench } from './places/Bench';
import { Parasol } from './places/Parasol';
import { Tent } from './places/Tent';

// Step 2 of the production order (docs/rain-world.md): the whole camp as
// boxes and planes at their real sizes, before any model is generated.

const COLORS: Record<Kind, string> = {
  tent: '#c9806a',
  car: '#6f7682',
  cabin: '#9a8f80',
  eave: '#b9bcc0',
  bench: '#8a6a48',
  dock: '#8a6a48',
  parasol: '#d9c9a8',
  plaza: '#caa46a',
};

function terrainGeometry() {
  const g = new PlaneGeometry(MAP_SIZE, MAP_SIZE, 160, 160); // 0.5 m cells
  g.rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    p.setY(i, groundHeight(p.getX(i), p.getZ(i)));
  }
  g.computeVertexNormals();
  return g;
}

/** A flat strip of the given width along a polyline, draped on the ground. */
function ribbonGeometry(
  points: [number, number][],
  width: number,
  closed: boolean
) {
  const pos: number[] = [];
  const idx: number[] = [];
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const a = points[closed ? (i - 1 + n) % n : Math.max(0, i - 1)];
    const b = points[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz) || 1;
    const nx = (-dz / len) * (width / 2);
    const nz = (dx / len) * (width / 2);
    const [x, z] = points[i];
    for (const s of [1, -1]) {
      const px = x + nx * s;
      const pz = z + nz * s;
      pos.push(px, groundHeight(px, pz) + 0.025, pz);
    }
  }
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const a = i * 2;
    const b = ((i + 1) % n) * 2;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const densify = (points: [number, number][], step = 2) => {
  const out: [number, number][] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const [ax, az] = points[i];
    const [bx, bz] = points[i + 1];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step));
    for (let k = 0; k < n; k++) {
      out.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n]);
    }
  }
  out.push(points[points.length - 1]);
  return out;
};

function Trees() {
  const trunks = useRef<InstancedMesh>(null);
  const crowns = useRef<InstancedMesh>(null);
  useLayoutEffect(() => {
    const o = new Object3D();
    TREES.forEach((t, i) => {
      const y = groundHeight(t.x, t.z);
      o.position.set(t.x, y + 1.5 * t.s, t.z);
      o.scale.set(t.s, t.s, t.s);
      o.updateMatrix();
      trunks.current!.setMatrixAt(i, o.matrix);
      o.position.set(t.x, y + 6 * t.s, t.z);
      o.updateMatrix();
      crowns.current!.setMatrixAt(i, o.matrix);
    });
    trunks.current!.instanceMatrix.needsUpdate = true;
    crowns.current!.instanceMatrix.needsUpdate = true;
  }, []);
  return (
    <>
      <instancedMesh ref={trunks} args={[undefined, undefined, TREES.length]}>
        <cylinderGeometry args={[0.3, 0.4, 3, 6]} />
        <meshStandardMaterial color="#5b4a3a" />
      </instancedMesh>
      <instancedMesh ref={crowns} args={[undefined, undefined, TREES.length]}>
        <coneGeometry args={[2.6, 7, 7]} />
        <meshStandardMaterial color="#3f6b46" flatShading />
      </instancedMesh>
    </>
  );
}

export function Greybox({
  wireframe,
  turf,
  parasolLight,
  tentLight,
  onPick,
}: {
  wireframe: boolean;
  /** Draw the lawn on the ground, or leave it the plain greybox colour. */
  turf: boolean;
  /** How bright the parasol's lamps are, 0 to 1. */
  parasolLight: number;
  /** How bright the tent's lamps are, 0 to 1. */
  tentLight: number;
  /** A place that can be entered was clicked. */
  onPick: (place: Placed) => void;
}) {
  const terrain = useMemo(() => terrainGeometry(), []);
  const lawn = useMemo(() => createLawn('#4c6a4f'), []);
  // The lawn's pile: the terrain again, once per layer, top layer first so
  // that the layers under it are mostly skipped.
  const pile = useMemo(() => {
    const g = new InstancedBufferGeometry();
    g.index = terrain.index;
    g.setAttribute('position', terrain.getAttribute('position'));
    g.setAttribute('normal', terrain.getAttribute('normal'));
    g.setAttribute(
      'aLayer',
      new InstancedBufferAttribute(
        Float32Array.from(
          { length: PILE_LAYERS },
          (_, i) => (PILE_LAYERS - i) / PILE_LAYERS
        ),
        1
      )
    );
    g.instanceCount = PILE_LAYERS;
    return g;
  }, [terrain]);
  useEffect(() => {
    turfShown.value = turf ? 1 : 0;
  }, [turf]);
  const paths = useMemo(() => {
    const ring: [number, number][] = [];
    for (let i = 0; i < 90; i++) {
      const a = (i / 90) * Math.PI * 2;
      ring.push([Math.cos(a) * TRAIL.rx, Math.sin(a) * TRAIL.rz]);
    }
    return [
      ribbonGeometry(ring, TRAIL.width, true),
      ...PATHS.map((p) => ribbonGeometry(densify(p, 0.25), 1.6, false)),
    ];
  }, []);
  useLayoutEffect(
    () => () => {
      terrain.dispose();
      paths.forEach((g) => g.dispose());
      pile.dispose();
      lawn.ground.dispose();
      lawn.pile.dispose();
      lawn.cover.dispose();
    },
    [terrain, paths, pile, lawn]
  );

  const point = (e: ThreeEvent<PointerEvent>) => devState.pointer.copy(e.point);

  return (
    <group>
      <mesh geometry={terrain} onPointerMove={point}>
        <primitive
          object={lawn.ground}
          attach="material"
          wireframe={wireframe}
        />
      </mesh>
      {turf && !wireframe && (
        <mesh geometry={pile} material={lawn.pile} frustumCulled={false} />
      )}
      {paths.map((g, i) => (
        <mesh key={i} geometry={g}>
          <meshStandardMaterial color="#d6b77c" />
        </mesh>
      ))}
      <mesh
        position={[PLAZA.x, groundHeight(PLAZA.x, PLAZA.z) + 0.045, PLAZA.z]}
        rotation-x={-Math.PI / 2}
      >
        <circleGeometry args={[PLAZA.radius, 32]} />
        <meshStandardMaterial color={COLORS.plaza} />
      </mesh>
      {PLACED.filter(
        (p) => p.kind !== 'parasol' && p.kind !== 'tent' && p.kind !== 'bench'
      ).map((p) => (
        <mesh
          key={p.id}
          position={[p.x, baseHeight(p) + p.size[1] / 2, p.z]}
          rotation-y={(-p.facing * Math.PI) / 180}
          onClick={(e) => {
            // A drag to look around ends in a click too; ignore those.
            if (p.seats.length && e.delta < 5) onPick(p);
          }}
        >
          <boxGeometry args={p.size} />
          <meshStandardMaterial
            color={COLORS[p.kind]}
            transparent
            opacity={p.kind === 'tent' || p.kind === 'car' ? 0.55 : 1}
          />
        </mesh>
      ))}
      {PLACED.filter((p) => p.kind === 'parasol').map((p) => (
        <Parasol key={p.id} place={p} light={parasolLight} />
      ))}
      {PLACED.filter((p) => p.kind === 'tent').map((p) => (
        <Tent key={p.id} place={p} light={tentLight} onPick={onPick} />
      ))}
      <Suspense fallback={null}>
        {PLACED.filter((p) => p.kind === 'bench').map((p) => (
          <Bench key={p.id} place={p} onPick={onPick} />
        ))}
      </Suspense>
      <Trees />
    </group>
  );
}
