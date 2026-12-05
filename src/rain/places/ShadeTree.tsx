import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import {
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  Uint32BufferAttribute,
  Vector3,
} from 'three';
import { useGLTF, useTexture } from '@react-three/drei';
import { useControls } from 'leva';
import { skyUniforms } from '../atmosphere/skyState';
import { groundHeight } from '../layout';

// The shade tree (docs/rain-assets.md): a big tree to sit under and
// listen to the rain. Its trunk and boughs are a model made in Meshy; its
// leaves are hung here, one card each, in sprigs round the ends of the
// boughs, so that each leaf knows where it hangs and can later be moved by
// the wind and the rain on its own.

const LEAF_URL = '/textures/rain/zelkova-leaf.png';

/**
 * The trunks being compared, side by side. `scale` is the tree's size
 * against the file's, `fork` where the trunk forks as a part of the wood's
 * height, `stout` how much thicker the trunk is made below the fork,
 * `twigs` whether the file brings its own twigs for the leaves to grow on,
 * `light` how much lighter its bark is made.
 */
const SHAPES = {
  // The first: a squat, gnarled old trunk, about 10 m across. Not standing
  // now; kept to go back to.
  old: {
    url: '/models/rain/shade-tree.glb',
    scale: new Vector3(5, 6.4, 5),
    fork: 0.36,
    stout: 1,
    twigs: false,
    light: 1,
  },
  // The second: a tall slim trunk under a wide flat fan of boughs. The file
  // is half as deep as it is wide, so it is stretched in depth to be round.
  umbrella: {
    url: '/models/rain/shade-tree-umbrella.glb',
    scale: new Vector3(5.4, 4.6, 8.2),
    fork: 0.42,
    stout: 1.5,
    twigs: false,
    light: 1,
  },
  // The third: a tall trunk whose boughs fork again and again, deeper from
  // front to back than the second. Not standing now; kept to go back to.
  veins: {
    url: '/models/rain/shade-tree-veins.glb',
    scale: new Vector3(6.3, 3.4, 8),
    fork: 0.48,
    stout: 1.15,
    twigs: false,
    light: 1,
  },
  // The fourth, and the one that stands: a straight trunk with a leader up its middle and a round
  // crown of fine twigs, standing in a ring of soil. The file's twigs came
  // as loose shards; they were joined up when it was packed
  // (docs/rain-assets.md). Its leaves grow straight from its own twigs.
  dome: {
    url: '/models/rain/shade-tree-dome.glb',
    scale: new Vector3(5, 4.5, 5),
    fork: 0.3,
    stout: 1,
    twigs: true,
    light: 1,
  },
};
export type TreeShape = keyof typeof SHAPES;
type Shape = (typeof SHAPES)[TreeShape];

/** The bark of a young twig. */
const TWIG = '#5b4a3d';
const LEAVES_PER_SPRIG = 6;
/** The size of the cells the wood is cut into to clothe every bough, metres. */
const CELL = 0.7;
/** How many sprigs grow on each twig. */
const SPRIGS_PER_TWIG = 5;
/** The share of the chance twigs that grow up into the heart of the crown. */
const HEART = 0.38;
/** How wide the leaf is against its length, as in its picture. */
const LEAF_WIDTH = 0.56;

/** A leaf: stem at the origin, tip up +y, upper face +z, folded along its rib. */
function leafGeometry() {
  const g = new PlaneGeometry(LEAF_WIDTH, 1, 2, 1).translate(0, 0.5, 0);
  const at = g.getAttribute('position');
  const uv = g.getAttribute('uv');
  for (let i = 0; i < at.count; i++) {
    at.setZ(i, (Math.abs(at.getX(i)) / (LEAF_WIDTH / 2)) * 0.07);
    uv.setX(i, 0.5 + at.getX(i));
  }
  g.computeVertexNormals();
  return g;
}

/** Where every leaf hangs: its place, its turn, its shade and which way is out. */
function hangLeaves(
  wood: BufferGeometry,
  shape: Shape,
  sprigs: number,
  size: number
) {
  const TREE_SCALE = shape.scale;
  const FORK = shape.fork;
  let seed = 20261205;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const around = (v: Vector3) => {
    const z = rnd() * 2 - 1;
    const a = rnd() * Math.PI * 2;
    const r = Math.sqrt(1 - z * z);
    return v.set(Math.cos(a) * r, z, Math.sin(a) * r);
  };

  const at = wood.getAttribute('position');
  wood.computeBoundingBox();
  const box = wood.boundingBox!;
  const base = box.min.y;
  const height = (box.max.y - base) * TREE_SCALE.y;
  const fork = height * FORK;
  const reach =
    Math.max(box.max.x, -box.min.x, box.max.z, -box.min.z) * TREE_SCALE.x;
  // The middle of the crown, a little above the fork.
  const middle = new Vector3(0, fork + height * 0.12, 0);

  // Sprigs grow from the wood above the fork, more of them high up and far
  // out, but the middle of the crown is not left bare.
  const spots: number[] = [];
  const odds: number[] = [];
  let total = 0;
  const p = new Vector3();
  // Every stretch of bough bears leaves: the wood is cut into cells, and
  // each cell with wood in it is given its own sprigs before the rest are
  // spread by chance. Thin boughs have few corners, so the middles of the
  // wood's faces count as wood too.
  const cells = new Map<string, number[]>();
  const index = wood.getIndex();
  const faces = index ? index.count / 3 : 0;
  const q = new Vector3();
  for (let i = 0; i < at.count + faces; i++) {
    if (i < at.count) p.fromBufferAttribute(at, i);
    else {
      const f = (i - at.count) * 3;
      p.fromBufferAttribute(at, index!.getX(f))
        .add(q.fromBufferAttribute(at, index!.getX(f + 1)))
        .add(q.fromBufferAttribute(at, index!.getX(f + 2)))
        .divideScalar(3);
    }
    p.multiply(TREE_SCALE);
    p.y -= base * TREE_SCALE.y;
    if (p.y < fork + 0.5) continue;
    const up = (p.y - fork) / (height - fork);
    const out = Math.hypot(p.x, p.z) / reach;
    total += 0.06 + Math.sqrt(up) * (0.4 + 0.6 * out);
    odds.push(total);
    // Boughs near the trunk stay bare, as on a real tree.
    if (out > 0.22 || up > 0.45) {
      const key = `${Math.floor(p.x / CELL)},${Math.floor(p.y / CELL)},${Math.floor(p.z / CELL)}`;
      const cell = cells.get(key);
      if (cell) cell.push(spots.length);
      else cells.set(key, [spots.length]);
    }
    spots.push(p.x, p.y, p.z);
  }
  const sure = [...cells.values()];

  const count = sprigs * LEAVES_PER_SPRIG;
  const matrices = new Float32Array(count * 16);
  const colors = new Float32Array(count * 3);
  const outs = new Float32Array(count * 3);
  const UP = new Vector3(0, 1, 0);
  const twig = new Vector3();
  const side = new Vector3();
  const jitter = new Vector3();
  const start = new Vector3();
  const place = new Vector3();
  const along = new Vector3();
  const face = new Vector3();
  const across = new Vector3();
  const out = new Vector3();
  const m = new Matrix4();
  const tint = new Color();
  let crown = 0;
  let k = 0;
  // Nothing hangs in the air. Twigs grow from the wood, sprigs grow from
  // the twigs, and every leaf sits on its sprig; twigs and sprigs are drawn.
  const tubes = {
    at: [] as number[],
    normal: [] as number[],
    index: [] as number[],
  };
  const tangent = new Vector3();
  const u = new Vector3();
  const v = new Vector3();
  const ring = new Vector3();
  const EAST = new Vector3(1, 0, 0);
  /** A three-sided tube through the points, `from` thick at its start. */
  const tube = (points: Vector3[], from: number, to: number) => {
    const first = tubes.at.length / 3;
    for (let i = 0; i < points.length; i++) {
      tangent
        .copy(points[Math.min(i + 1, points.length - 1)])
        .sub(points[Math.max(i - 1, 0)])
        .normalize();
      u.crossVectors(tangent, Math.abs(tangent.y) < 0.9 ? UP : EAST);
      u.normalize();
      v.crossVectors(tangent, u);
      const r = from + ((to - from) * i) / (points.length - 1);
      for (let j = 0; j < 3; j++) {
        const a = (j / 3) * Math.PI * 2;
        ring
          .copy(u)
          .multiplyScalar(Math.cos(a))
          .addScaledVector(v, Math.sin(a));
        tubes.normal.push(ring.x, ring.y, ring.z);
        ring.multiplyScalar(r).add(points[i]);
        tubes.at.push(ring.x, ring.y, ring.z);
      }
      if (i === 0) continue;
      for (let j = 0; j < 3; j++) {
        const a0 = first + (i - 1) * 3 + j;
        const a1 = first + (i - 1) * 3 + ((j + 1) % 3);
        tubes.index.push(a0, a1, a0 + 3, a1, a1 + 3, a0 + 3);
      }
    }
  };

  // The twigs: one from every cell of wood first, so that no bough is left
  // bare, then the rest by chance, likelier high up and far out. Half of
  // them lean round the trunk, into the gaps between the boughs.
  // A trunk that brings its own twigs needs none: each sprig then grows
  // straight from the wood, from a "twig" of no length.
  const direct = shape.twigs;
  const twigs = direct
    ? sprigs
    : Math.max(1, Math.ceil(sprigs / SPRIGS_PER_TWIG));
  const sureTwigs = direct ? 0 : Math.min(Math.floor(twigs * 0.5), sure.length);
  const roots = new Float32Array(twigs * 3);
  const leans = new Float32Array(twigs * 3);
  const lengths = new Float32Array(twigs);
  const path = [0, 1, 2, 3, 4].map(() => new Vector3());
  /** The point `t` of the way along twig `b`, which droops toward its end. */
  const onTwig = (b: number, t: number, to: Vector3) =>
    to
      .fromArray(roots, b * 3)
      .addScaledVector(twig.fromArray(leans, b * 3), lengths[b] * t)
      .addScaledVector(UP, -0.22 * lengths[b] * t * t);
  for (let b = 0; b < twigs; b++) {
    // The trunk forks into a V with no bough up its middle, which leaves
    // the heart of the crown empty. Some of the twigs are long shoots that
    // grow from the inner boughs up into that gap.
    const inward = !direct && b >= sureTwigs && rnd() < HEART;
    if (b < sureTwigs) {
      const cell = sure[b];
      p.fromArray(spots, cell[Math.floor(rnd() * cell.length)]);
    } else {
      // Those for the heart of the crown start from wood near the trunk.
      for (let tries = 0; tries < 30; tries++) {
        const pick = rnd() * total;
        let lo = 0;
        let hi = odds.length - 1;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (odds[mid] < pick) lo = mid + 1;
          else hi = mid;
        }
        p.fromArray(spots, lo * 3);
        if (!inward || Math.hypot(p.x, p.z) < reach * 0.45) break;
      }
    }
    out.copy(p).sub(middle).normalize();
    side.crossVectors(UP, out).normalize();
    start
      .copy(out)
      .multiplyScalar(0.7)
      .addScaledVector(side, rnd() < 0.5 ? (rnd() * 2 - 1) * 1.1 : 0)
      .addScaledVector(around(jitter), 0.45)
      .addScaledVector(UP, 0.3)
      .normalize();
    lengths[b] = b < sureTwigs ? 0.4 + rnd() * 0.9 : 0.6 + rnd() * 1.6;
    if (inward) {
      // Toward a point over the trunk, in the upper half of the crown.
      const a = rnd() * Math.PI * 2;
      const r = Math.sqrt(rnd()) * reach * 0.34;
      start
        .set(
          Math.cos(a) * r,
          fork + (height - fork) * (0.7 + rnd() * 0.45),
          Math.sin(a) * r
        )
        .sub(p);
      lengths[b] = Math.min(3.4, start.length() * (0.7 + rnd() * 0.4));
      // It droops on the way, so it sets off a little higher.
      start.normalize().addScaledVector(UP, 0.22).normalize();
    }
    p.toArray(roots, b * 3);
    start.toArray(leans, b * 3);
    if (direct) {
      lengths[b] = 0;
      continue;
    }
    for (let i = 0; i < path.length; i++)
      onTwig(b, i / (path.length - 1), path[i]);
    tube(path, 0.01 + 0.011 * lengths[b], 0.006);
  }

  const stalk = [new Vector3(), new Vector3(), new Vector3()];
  for (let s = 0; s < sprigs; s++) {
    // Each twig ends in a sprig; the others grow along it.
    const b = s % twigs;
    const t = s < twigs ? 1 : 0.15 + 0.8 * Math.sqrt(rnd());
    onTwig(b, t, start);
    // The way the twig runs here.
    twig
      .fromArray(leans, b * 3)
      .addScaledVector(UP, -0.44 * t)
      .normalize();
    out.copy(start).sub(middle).normalize();
    // The sprig leaves the twig forward and outward, each its own way.
    twig
      .multiplyScalar(s < twigs ? 1 : 0.5)
      .addScaledVector(out, 0.3)
      .addScaledVector(around(jitter), s < twigs ? 0.3 : 0.75)
      .addScaledVector(UP, 0.15)
      .normalize();
    side.crossVectors(twig, UP).normalize();

    const length = size * (direct ? 2.4 : 3.4) * (0.7 + rnd() * 0.6);
    for (let i = 0; i < stalk.length; i++) {
      const t = i / (stalk.length - 1);
      stalk[i]
        .copy(start)
        .addScaledVector(twig, length * t)
        .addScaledVector(UP, -0.3 * length * t * t);
    }
    tube(stalk, 0.006, 0.003);
    for (let i = 0; i < LEAVES_PER_SPRIG; i++, k++) {
      const t = (i + 0.7) / LEAVES_PER_SPRIG;
      place
        .copy(start)
        .addScaledVector(twig, length * t)
        .addScaledVector(UP, -0.3 * length * t * t);
      // Leaves alternate to either side of the twig; the last one ends it.
      const turn = i === LEAVES_PER_SPRIG - 1 ? 0 : i % 2 ? 0.85 : -0.85;
      along
        .copy(twig)
        .multiplyScalar(0.6)
        .addScaledVector(side, turn)
        .addScaledVector(UP, -0.12 - rnd() * 0.3)
        .addScaledVector(around(jitter), 0.18)
        .normalize();
      // Upper faces turn to the sky, each a little its own way.
      face.copy(UP).addScaledVector(around(jitter), 0.5);
      across.crossVectors(along, face).normalize();
      face.crossVectors(across, along).normalize();
      const scale = size * (0.75 + rnd() * 0.5);
      m.makeBasis(across, along, face).scale(jitter.setScalar(scale));
      m.setPosition(place);
      m.toArray(matrices, k * 16);
      crown = Math.max(crown, place.distanceTo(middle));
      out.copy(place).sub(middle).normalize().addScaledVector(UP, 0.35);
      out.normalize().toArray(outs, k * 3);
      // Kept for the shade below: how far out this leaf hangs.
      colors[k * 3] = place.distanceTo(middle);
      colors[k * 3 + 1] = rnd();
      colors[k * 3 + 2] = rnd();
    }
  }
  // Dark inside the crown, bright at its skin, and no two leaves alike.
  for (let i = 0; i < count; i++) {
    const depth = colors[i * 3] / crown;
    const t = Math.min(1, Math.max(0, (depth - 0.45) / 0.5));
    const shade =
      (0.7 + 0.3 * t * t * (3 - 2 * t)) * (0.86 + colors[i * 3 + 1] * 0.28);
    const warm = colors[i * 3 + 2] - 0.5;
    tint.setRGB(shade * (1 + warm * 0.2), shade, shade * (1 - warm * 0.25));
    tint.toArray(colors, i * 3);
  }
  return {
    count,
    matrices,
    colors,
    outs,
    tubes,
    rest: -base * TREE_SCALE.y,
  };
}

function leafMaterial(map: MeshStandardMaterial['map']) {
  const material = new MeshStandardMaterial({
    map,
    alphaTest: 0.4,
    side: DoubleSide,
    roughness: 0.7,
    metalness: 0,
  });
  // The picture of the leaf is a deep green; the evening needs it lighter.
  material.color.setRGB(2.5, 2.5, 1.95);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDir = skyUniforms.uSunDir;
    shader.uniforms.uPhase = skyUniforms.uPhase;
    shader.vertexShader = `attribute vec3 aOut;
varying vec3 vToEye;
${shader.vertexShader}`
      .replace(
        '#include <defaultnormal_vertex>',
        `#include <defaultnormal_vertex>
        // Light the crown as one round mass, not as thousands of flat cards.
        transformedNormal = normalize(mix(transformedNormal, normalMatrix * aOut, 0.7));`
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vToEye = cameraPosition - (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;`
      );
    shader.fragmentShader = `uniform vec3 uSunDir;
uniform float uPhase;
varying vec3 vToEye;
${shader.fragmentShader}`
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // The underside of a leaf is duller.
        if (!gl_FrontFacing) diffuseColor.rgb *= 0.86;`
      )
      .replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
        #ifdef DOUBLE_SIDED
          // Both faces take the crown's light alike.
          normal *= faceDirection;
        #endif`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        // Leaves are thin: looking toward the low sun, its light comes through.
        float through = pow(max(dot(-normalize(vToEye), uSunDir), 0.0), 3.0);
        totalEmissiveRadiance += diffuseColor.rgb * vec3(1.3, 1.05, 0.55) *
          through * 0.6 * (1.0 - smoothstep(0.35, 0.85, uPhase));`
      );
  };
  material.customProgramCacheKey = () => 'rain-shade-tree-leaves-v2';
  return material;
}

/** The trunk, made stouter below its fork. A new geometry; the file's is kept. */
function stoutGeometry(source: BufferGeometry, shape: Shape) {
  const g = source.clone();
  if (shape.stout === 1) return g;
  g.computeBoundingBox();
  const box = g.boundingBox!;
  const at = g.getAttribute('position');
  for (let i = 0; i < at.count; i++) {
    const h = (at.getY(i) - box.min.y) / (box.max.y - box.min.y) / shape.fork;
    const t = Math.min(1, Math.max(0, (h - 0.35) / 0.75));
    const k = shape.stout + (1 - shape.stout) * t * t * (3 - 2 * t);
    at.setX(i, at.getX(i) * k);
    at.setZ(i, at.getZ(i) * k);
  }
  g.computeVertexNormals();
  return g;
}

/** A shade tree of the given trunk at (x, z). */
export function ShadeTree({
  shape: which,
  x,
  z,
}: {
  shape: TreeShape;
  x: number;
  z: number;
}) {
  const shape = SHAPES[which];
  const { sprigs, size } = useControls('나무', {
    sprigs: { label: '잎가지 수', value: 3400, min: 200, max: 6000, step: 50 },
    size: {
      label: '잎 크기 (m)',
      value: 0.3,
      min: 0.1,
      max: 0.45,
      step: 0.01,
    },
  });
  const { scene } = useGLTF(shape.url);
  const leafMap = useTexture(LEAF_URL);
  const wood = useMemo(() => {
    let found: Mesh | null = null;
    scene.traverse((child) => {
      if (!found && child instanceof Mesh) found = child;
    });
    const mesh = found as unknown as Mesh;
    const material = (mesh.material as MeshStandardMaterial).clone();
    material.roughness = 0.9;
    material.metalness = 0;
    material.normalScale.setScalar(0.7);
    // The bark, a little lighter and warmer than its picture.
    material.color.setRGB(1.4, 1.3, 1.15).multiplyScalar(shape.light);
    return { geometry: stoutGeometry(mesh.geometry, shape), material };
  }, [scene, shape]);
  const leaf = useMemo(() => {
    const map = leafMap.clone();
    map.colorSpace = SRGBColorSpace;
    map.anisotropy = 8;
    map.needsUpdate = true;
    return { map, geometry: leafGeometry(), material: leafMaterial(map) };
  }, [leafMap]);
  const hung = useMemo(
    () => hangLeaves(wood.geometry, shape, sprigs, size),
    [wood, shape, sprigs, size]
  );
  // The twigs and sprigs the leaves grow on, as one mesh.
  const twigs = useMemo(() => {
    const geometry = new BufferGeometry();
    geometry.setAttribute(
      'position',
      new Float32BufferAttribute(hung.tubes.at, 3)
    );
    geometry.setAttribute(
      'normal',
      new Float32BufferAttribute(hung.tubes.normal, 3)
    );
    geometry.setIndex(new Uint32BufferAttribute(hung.tubes.index, 1));
    const material = new MeshStandardMaterial({ color: TWIG, roughness: 0.9 });
    return { geometry, material };
  }, [hung]);
  useEffect(
    () => () => {
      twigs.geometry.dispose();
      twigs.material.dispose();
    },
    [twigs]
  );
  const leaves = useRef<InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = leaves.current!;
    mesh.instanceMatrix = new InstancedBufferAttribute(hung.matrices, 16);
    mesh.instanceColor = new InstancedBufferAttribute(hung.colors, 3);
    mesh.geometry.setAttribute(
      'aOut',
      new InstancedBufferAttribute(hung.outs, 3)
    );
    mesh.count = hung.count;
  }, [hung]);
  useEffect(
    () => () => {
      wood.geometry.dispose();
      wood.material.dispose();
    },
    [wood]
  );
  useEffect(
    () => () => {
      leaf.map.dispose();
      leaf.geometry.dispose();
      leaf.material.dispose();
    },
    [leaf]
  );
  return (
    <group position={[x, groundHeight(x, z), z]}>
      <mesh
        geometry={wood.geometry}
        material={wood.material}
        position-y={hung.rest - 0.12}
        scale={shape.scale}
      />
      <mesh
        geometry={twigs.geometry}
        material={twigs.material}
        frustumCulled={false}
      />
      <instancedMesh
        // A new mesh for a new number of leaves; the buffers are sized once.
        key={hung.count}
        ref={leaves}
        args={[leaf.geometry, leaf.material, hung.count]}
        frustumCulled={false}
      />
    </group>
  );
}
useGLTF.preload(SHAPES.old.url);
useGLTF.preload(SHAPES.umbrella.url);
useGLTF.preload(SHAPES.veins.url);
useGLTF.preload(SHAPES.dome.url);
