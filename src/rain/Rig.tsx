import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Group, MathUtils } from 'three';
import {
  blocked,
  CHARACTER,
  DOCK,
  floorHeight,
  groundHeight,
  MAP_SIZE,
  PLACED,
  SEATS,
  type Placed,
} from './layout';
import { devState } from './dev/devState';

export type CameraMode = 'walk' | 'fly' | 'top' | 'seat';

const RAD = Math.PI / 180;
const HALF = MAP_SIZE / 2 - 2;
const ENTERABLE = PLACED.filter((p) => p.seats.length);
/** The highest step a walker takes in stride, metres. */
const STEP = 0.35;
/** How close to a place's edge the player must be to enter it. */
const REACH = 2.5;
const onDock = (x: number, z: number) =>
  Math.abs(x) < DOCK.halfWidth && z > DOCK.zMin && z < DOCK.zMax;

interface Props {
  mode: CameraMode;
  seatId: string;
  /** Vertical field of view, degrees. */
  fov: number;
  /** The place within reach while walking. */
  onNear: (place: Placed | null) => void;
  /** E was pressed beside a place. */
  onEnter: (place: Placed) => void;
  onLeave: () => void;
}

/**
 * The player capsule and every camera: third-person walking, free flight,
 * the map from above, and a seat's own eye point (the viewpoint principle in
 * docs/rain-world.md: the real place, eye height and posture).
 */
// ?view=x,y,z,bearing,pitch (metres and degrees) opens free flight at that
// spot looking that way, so any view can be linked to or screenshotted.
const START_VIEW = (() => {
  const v = new URLSearchParams(location.search)
    .get('view')
    ?.split(',')
    .map(Number);
  return v && v.length === 5 && v.every(Number.isFinite) ? v : null;
})();

export function Rig({ mode, seatId, fov, onNear, onEnter, onLeave }: Props) {
  const { camera, gl } = useThree();
  const body = useRef<Group>(null);
  const s = useRef({
    keys: new Set<string>(),
    yaw: 0, // compass bearing the camera looks along, radians
    pitch: -0.25,
    flyPos: [0, 12, 45] as [number, number, number],
    top: [0, 80, 0] as [number, number, number],
    near: null as Placed | null,
    heading: 0,
    viewed: false,
  });
  const live = useRef({ mode, onNear, onEnter, onLeave });
  useEffect(() => {
    live.current = { mode, onNear, onEnter, onLeave };
  });

  const seat =
    mode === 'seat' ? SEATS.find((v) => v.seat.id === seatId) : undefined;

  // Entering a seat or a mode starts from that view's own direction.
  useEffect(() => {
    const st = s.current;
    if (mode === 'seat' && seat) {
      st.yaw = seat.bearing * RAD;
      st.pitch = seat.seat.pitch * RAD;
    } else if (mode === 'fly') {
      if (START_VIEW && !st.viewed) {
        st.viewed = true;
        st.flyPos = [START_VIEW[0], START_VIEW[1], START_VIEW[2]];
        st.yaw = START_VIEW[3] * RAD;
        st.pitch = START_VIEW[4] * RAD;
      } else {
        st.flyPos = [camera.position.x, camera.position.y, camera.position.z];
      }
    } else if (mode === 'walk') {
      st.pitch = -0.25;
    }
  }, [mode, seat, camera]);

  useEffect(() => {
    const st = s.current;
    const el = gl.domElement;
    const typing = (e: KeyboardEvent) =>
      e.target instanceof HTMLElement &&
      /INPUT|TEXTAREA|SELECT/.test(e.target.tagName);
    const down = (e: KeyboardEvent) => {
      if (typing(e) || e.metaKey || e.ctrlKey) return;
      st.keys.add(e.code);
      const now = live.current;
      if (e.code === 'KeyE' && !e.repeat) {
        if (now.mode === 'seat') now.onLeave();
        else if (now.mode === 'walk' && st.near) now.onEnter(st.near);
      }
      if (e.code === 'Escape' && now.mode === 'seat') now.onLeave();
    };
    const up = (e: KeyboardEvent) => st.keys.delete(e.code);
    const blur = () => st.keys.clear();
    let drag = false;
    const pdown = (e: PointerEvent) => {
      drag = true;
      el.setPointerCapture(e.pointerId);
    };
    const pup = () => (drag = false);
    const pmove = (e: PointerEvent) => {
      if (!drag || live.current.mode === 'top') return;
      st.yaw -= e.movementX * 0.004;
      st.pitch = MathUtils.clamp(st.pitch - e.movementY * 0.004, -1.45, 1.45);
    };
    const wheel = (e: WheelEvent) => {
      if (live.current.mode !== 'top') return;
      st.top[1] = MathUtils.clamp(st.top[1] * (1 + e.deltaY * 0.001), 10, 140);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    el.addEventListener('pointerdown', pdown);
    el.addEventListener('pointerup', pup);
    el.addEventListener('pointermove', pmove);
    el.addEventListener('wheel', wheel, { passive: true });
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
      el.removeEventListener('pointerdown', pdown);
      el.removeEventListener('pointerup', pup);
      el.removeEventListener('pointermove', pmove);
      el.removeEventListener('wheel', wheel);
    };
  }, [gl]);

  useFrame((state, rawDt) => {
    const cam = state.camera;
    const st = s.current;
    const dt = Math.min(rawDt, 0.05);
    const k = st.keys;
    const fwd = (k.has('KeyW') ? 1 : 0) - (k.has('KeyS') ? 1 : 0);
    const side = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0);
    const fast = k.has('ShiftLeft') || k.has('ShiftRight');
    const sin = Math.sin(st.yaw);
    const cos = Math.cos(st.yaw);
    const p = devState.player;
    cam.rotation.order = 'YXZ';
    if ('fov' in cam && cam.fov !== fov) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }

    if (mode === 'walk') {
      if (fwd || side) {
        const len = Math.hypot(fwd, side);
        const dx = (sin * fwd + cos * side) / len;
        const dz = (-cos * fwd + sin * side) / len;
        const speed = fast ? 9 : 3.5;
        const nx = MathUtils.clamp(p.x + dx * speed * dt, -HALF, HALF);
        const nz = MathUtils.clamp(p.z + dz * speed * dt, -HALF, HALF);
        // The sea is not walkable; the dock is. Walls and posts stop a
        // walker, who then slides along them if the way is partly open.
        // Someone who is somehow inside one already may walk out.
        const stuck = blocked(p.x, p.z);
        // A ledge too high to step up is a wall too: the side of the
        // cabin's footing, where the beach falls away under its floor.
        const stands = (x: number, z: number) =>
          Math.max(
            groundHeight(x, z),
            onDock(x, z) ? 0.6 : -Infinity,
            floorHeight(x, z)
          );
        const here = stands(p.x, p.z);
        const open = (x: number, z: number) =>
          (onDock(x, z) || groundHeight(x, z) > -0.15) &&
          (stuck || !blocked(x, z)) &&
          stands(x, z) - here <= STEP;
        if (open(nx, nz)) {
          p.x = nx;
          p.z = nz;
        } else if (open(nx, p.z)) p.x = nx;
        else if (open(p.x, nz)) p.z = nz;
        st.heading = Math.atan2(dx, -dz);
      }
      p.y = Math.max(
        groundHeight(p.x, p.z),
        onDock(p.x, p.z) ? 0.6 : -Infinity,
        floorHeight(p.x, p.z)
      );
      const cp = Math.cos(st.pitch);
      const dist = 6;
      const cx = p.x - sin * cp * dist;
      const cz = p.z + cos * cp * dist;
      const cy = p.y + CHARACTER.standEye - Math.sin(st.pitch) * dist;
      cam.position.set(cx, Math.max(cy, groundHeight(cx, cz) + 0.4), cz);
      cam.rotation.set(st.pitch, -st.yaw, 0);

      let near: Placed | null = null;
      let best = REACH;
      for (const place of ENTERABLE) {
        const d =
          Math.hypot(place.x - p.x, place.z - p.z) -
          Math.max(place.size[0], place.size[2]) / 2;
        if (d < best) {
          best = d;
          near = place;
        }
      }
      if (near !== st.near) {
        st.near = near;
        live.current.onNear(near);
      }
    } else if (mode === 'seat' && seat) {
      const base = seat.bearing * RAD;
      const range = seat.seat.yawRange * RAD;
      st.yaw = MathUtils.clamp(st.yaw, base - range, base + range);
      cam.position.set(...seat.eye);
      cam.rotation.set(st.pitch, -st.yaw, 0);
    } else if (mode === 'fly') {
      const speed = (fast ? 30 : 8) * dt;
      const cp = Math.cos(st.pitch);
      const rise = (k.has('KeyE') ? 1 : 0) - (k.has('KeyQ') ? 1 : 0);
      st.flyPos[0] += (sin * cp * fwd + cos * side) * speed;
      st.flyPos[1] += (Math.sin(st.pitch) * fwd + rise) * speed;
      st.flyPos[2] += (-cos * cp * fwd + sin * side) * speed;
      cam.position.set(...st.flyPos);
      cam.rotation.set(st.pitch, -st.yaw, 0);
    } else {
      const speed = st.top[1] * (fast ? 1.5 : 0.6) * dt;
      st.top[0] += side * speed;
      st.top[2] -= fwd * speed;
      cam.position.set(...st.top);
      cam.rotation.set(-Math.PI / 2, 0, 0);
    }

    if (body.current) {
      body.current.visible = mode !== 'seat';
      body.current.position.copy(p);
      body.current.rotation.y = -st.heading;
    }
  });

  return (
    <group ref={body}>
      <mesh position-y={CHARACTER.height / 2}>
        <capsuleGeometry
          args={[
            CHARACTER.radius,
            CHARACTER.height - CHARACTER.radius * 2,
            6,
            12,
          ]}
        />
        <meshStandardMaterial color="#f2c94c" />
      </mesh>
      <mesh position={[0, CHARACTER.standEye, -CHARACTER.radius]}>
        <boxGeometry args={[0.3, 0.12, 0.2]} />
        <meshStandardMaterial color="#2b2b2b" />
      </mesh>
    </group>
  );
}
