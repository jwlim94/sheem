import { useEffect, useMemo } from 'react';
import {
  CanvasTexture,
  Color,
  Mesh,
  MeshStandardMaterial,
  RepeatWrapping,
  SRGBColorSpace,
  Vector2,
} from 'three';
import { useGLTF } from '@react-three/drei';
import { skyUniforms } from '../atmosphere/skyState';
import { baseHeight, type Placed } from '../layout';
import { wetUniform } from '../weather/wet';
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
/** The colour of the lamplight. */
const LAMP = '#ffd9a3';
/** Where the two paper doors are: just outside the long walls, in z. */
const DOORS = [-3.05, 3.05];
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
 * Rain on the cabin. Only what is open to the sky gets wet: the top of the
 * roof, not its underside, the walls or the floor in under the eaves. Wet
 * tin is darker and shines, water runs down its furrows in streaks, and it
 * holds a little of the sky.
 */
function wetRoof(material: MeshStandardMaterial, floor: number, place: Placed) {
  // Which way the roof's furrows run on the map: across the cabin's depth.
  const turn = (-place.facing * Math.PI) / 180;
  const uniforms = {
    uFloor: { value: floor },
    uMiddle: { value: new Vector2(place.x, place.z) },
    uAcross: { value: new Vector2(Math.sin(turn), Math.cos(turn)) },
  };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWet = wetUniform;
    shader.uniforms.uClock = skyUniforms.uClock;
    shader.uniforms.uPhase = skyUniforms.uPhase;
    shader.uniforms.uFloor = uniforms.uFloor;
    shader.uniforms.uMiddle = uniforms.uMiddle;
    shader.uniforms.uAcross = uniforms.uAcross;
    shader.vertexShader = `varying vec3 vCabinAt;
varying float vCabinUp;
${shader.vertexShader}`.replace(
      '#include <project_vertex>',
      `#include <project_vertex>
      vCabinAt = (modelMatrix * vec4(transformed, 1.0)).xyz;
      vCabinUp = normalize(mat3(modelMatrix) * objectNormal).y;`
    );
    shader.fragmentShader = `uniform float uWet;
uniform float uClock;
uniform float uPhase;
uniform float uFloor;
uniform vec2 uMiddle;
uniform vec2 uAcross;
varying vec3 vCabinAt;
varying float vCabinUp;
// How wet this spot is, and how much water is running over it just now.
float cabinWet;
float cabinRun;
float cabinHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
${shader.fragmentShader}`
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // The roof's top: facing up, and above the height of a head.
        float cabinRoof = smoothstep(0.15, 0.4, vCabinUp) * smoothstep(1.7, 2.1, vCabinAt.y - uFloor);
        // The tin in its picture is a blue-grey, and the evening's blue
        // light turns that to a heavy navy that sits apart from the pale
        // tent and parasol. So most of its blue is taken out: it is old
        // zinc, a pale warm grey that takes the colour of the sky it is
        // under, with a little of the paint and rust still showing.
        float cabinGrey = dot(diffuseColor.rgb, vec3(0.3, 0.5, 0.2));
        diffuseColor.rgb = mix(diffuseColor.rgb, cabinGrey * vec3(2.5, 2.15, 1.7), 0.85 * cabinRoof);
        cabinWet = uWet * cabinRoof;
        // Water runs down the furrows in streaks: each furrow has its own
        // pace, and a pulse of water passes down it now and then.
        vec2 flat_ = vCabinAt.xz - uMiddle;
        float down = abs(dot(flat_, uAcross));
        float furrow = floor(dot(flat_, vec2(uAcross.y, -uAcross.x)) / 0.21);
        float own = cabinHash(vec2(furrow, 3.0));
        cabinRun = smoothstep(0.75, 1.0, sin(down * (2.2 + own) - uClock * (2.0 + 2.0 * own) + own * 40.0));
        diffuseColor.rgb *= mix(1.0, 0.7, cabinWet);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, mix(0.42, 0.2, cabinRun), cabinWet);`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        // Wet tin holds the sky, most where it is seen at a slant, and the
        // running water catches it a little more.
        vec3 cabinSky = mix(vec3(0.42, 0.5, 0.75), vec3(0.06, 0.1, 0.22), uPhase);
        float slant = pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 3.0);
        totalEmissiveRadiance += cabinSky * cabinWet * (0.02 + 0.22 * slant) * (1.0 + 0.6 * cabinRun);`
      );
  };
  material.customProgramCacheKey = () => 'rain-cabin-v3';
}

/**
 * A paper door lit from behind, one tile of it, to repeat along the rooms'
 * sides: what shows in the open doorways is then a shut sliding door with a
 * lamp on inside. Two pictures of the same door. `face` is what it is made
 * of, old grey-brown wood like the walls round it and paper gone a little
 * yellow, which the evening lights like everything else. `glow` is the
 * lamp coming through: the paper only, uneven, and none through the wood.
 */
function paperDoorTextures() {
  const size = 512;
  const canvas = () => {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    return c;
  };
  const face = canvas();
  const glow = canvas();
  const f = face.getContext('2d')!;
  const g = glow.getContext('2d')!;
  // The same every time it is drawn.
  let seed = 7;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };

  // Paper: pale, mottled, with a few long fibres in it.
  f.fillStyle = '#cfc4ad';
  f.fillRect(0, 0, size, size);
  for (let i = 0; i < 260; i++) {
    f.fillStyle = `rgba(${rnd() < 0.5 ? '120,100,70' : '255,250,235'},${0.03 + rnd() * 0.05})`;
    const r = 6 + rnd() * 40;
    f.beginPath();
    f.ellipse(
      rnd() * size,
      rnd() * size,
      r,
      r * (0.4 + rnd() * 0.6),
      rnd() * 3,
      0,
      7
    );
    f.fill();
  }
  f.strokeStyle = 'rgba(110,95,70,0.14)';
  f.lineWidth = 1;
  for (let i = 0; i < 90; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const a = rnd() * 6.28;
    f.beginPath();
    f.moveTo(x, y);
    f.lineTo(
      x + Math.cos(a) * (8 + rnd() * 26),
      y + Math.sin(a) * (8 + rnd() * 26)
    );
    f.stroke();
  }
  // The lamp through it: brightest in the middle of the tile, patchy.
  const lamp = g.createRadialGradient(
    size / 2,
    size * 0.55,
    30,
    size / 2,
    size * 0.55,
    size * 0.75
  );
  lamp.addColorStop(0, '#ffffff');
  lamp.addColorStop(1, '#8a7a62');
  g.fillStyle = lamp;
  g.fillRect(0, 0, size, size);
  for (let i = 0; i < 160; i++) {
    g.fillStyle = `rgba(0,0,0,${0.03 + rnd() * 0.06})`;
    const r = 8 + rnd() * 46;
    g.beginPath();
    g.ellipse(
      rnd() * size,
      rnd() * size,
      r,
      r * (0.4 + rnd() * 0.6),
      rnd() * 3,
      0,
      7
    );
    g.fill();
  }

  // The woodwork: a frame round the leaf and thin bars across it, four
  // panes across and five up. Weathered like the boards of the walls: no
  // two bars quite the same grey-brown, with grain along each.
  const wood = (x: number, y: number, w: number, h: number) => {
    const tone = 0.82 + rnd() * 0.36;
    f.fillStyle = `rgb(${Math.round(84 * tone)},${Math.round(70 * tone)},${Math.round(58 * tone)})`;
    f.fillRect(x, y, w, h);
    const upright = h > w;
    for (let i = 0; i < (upright ? w : h) * 1.4; i++) {
      f.fillStyle = `rgba(${rnd() < 0.55 ? '30,22,16' : '170,150,128'},${0.08 + rnd() * 0.16})`;
      const across = rnd() * (upright ? w : h);
      const along = rnd() * (upright ? h : w);
      const run = 20 + rnd() * 120;
      if (upright) f.fillRect(x + across, y + along, 1, run);
      else f.fillRect(x + along, y + across, run, 1);
    }
    // A worn, paler edge on one side and a shadowed one on the other, so
    // it stands a little proud of the paper.
    f.fillStyle = 'rgba(210,195,170,0.2)';
    if (upright) f.fillRect(x, y, 1.5, h);
    else f.fillRect(x, y, w, 1.5);
    f.fillStyle = 'rgba(0,0,0,0.3)';
    if (upright) f.fillRect(x + w - 1.5, y, 1.5, h);
    else f.fillRect(x, y + h - 1.5, w, 1.5);
    // The paper next to it is in its shade.
    f.fillStyle = 'rgba(40,30,20,0.16)';
    if (upright) f.fillRect(x + w, y, 4, h);
    else f.fillRect(x, y + h, w, 4);
    // No light comes through wood.
    g.fillStyle = '#000';
    g.fillRect(x, y, w, h);
    g.fillStyle = 'rgba(0,0,0,0.35)';
    if (upright) g.fillRect(x - 3, y, w + 6, h);
    else g.fillRect(x, y - 3, w, h + 6);
  };
  const thin = 11;
  const thick = 34;
  for (let i = 1; i < 5; i++)
    wood(0, Math.round((i / 5) * size - thin / 2), size, thin);
  for (let i = 1; i < 4; i++)
    wood(Math.round((i / 4) * size - thin / 2), 0, thin, size);
  // The frame is drawn half on each side of the tile's edges, so that the
  // tiles join into one stile between two leaves.
  for (const at of [-thick / 2, size - thick / 2]) wood(0, at, size, thick);
  for (const at of [-thick / 2, size - thick / 2]) wood(at, 0, thick, size);

  return [face, glow].map((c) => {
    const t = new CanvasTexture(c);
    t.colorSpace = SRGBColorSpace;
    t.wrapS = t.wrapT = RepeatWrapping;
    t.anisotropy = 8;
    // A leaf of the door every 1.1 m along the house, one to its height.
    t.repeat.set(ROOM[0] / 1.1, 1);
    return t;
  }) as [CanvasTexture, CanvasTexture];
}

/** The cabin at its place. */
export function Cabin({
  place,
  light,
  onPick,
}: {
  place: Placed;
  /** How bright the lamp inside is, 0 to 1. */
  light: number;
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
    wetRoof(material, baseHeight(place) + CABIN_FLOOR, place);
    mesh.geometry.computeBoundingBox();
    // How far the underside of its slab is below its own origin.
    const rest = -mesh.geometry.boundingBox!.min.y * CABIN_SCALE[1];
    return { geometry: mesh.geometry, material, rest };
  }, [scene, place]);
  useEffect(() => () => material.dispose(), [material]);
  const [paperFace, paperGlow] = useMemo(() => paperDoorTextures(), []);
  const lampColor = useMemo(
    () => new Color(LAMP).multiplyScalar(0.06 + 0.62 * light),
    [light]
  );
  useEffect(
    () => () => {
      paperFace.dispose();
      paperGlow.dispose();
    },
    [paperFace, paperGlow]
  );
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
        <meshStandardMaterial
          map={paperFace}
          emissiveMap={paperGlow}
          emissive={lampColor}
          roughness={0.92}
        />
      </mesh>
      {/* What comes through the two paper doors: a warm pool on the floor
          and the posts under each eave, fading before the eave's edge. */}
      {DOORS.map((z) => (
        <pointLight
          key={z}
          position={[0, 1.25, z]}
          color={LAMP}
          intensity={5.5 * light}
          distance={8}
          decay={2}
        />
      ))}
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
